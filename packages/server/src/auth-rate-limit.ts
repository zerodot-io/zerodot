// SPDX-License-Identifier: AGPL-3.0-only
import type { Redis } from "ioredis";

/** One Lua call: count up, and start the window on the first request. Atomic in Valkey. */
const CONSUME = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]) ttl = tonumber(ARGV[1]) end
return {count, ttl}
`;

/**
 * Counters for the auth rate limit, kept in Valkey. All web and API processes share them.
 * The window is fixed: it starts at the first request of the key and ends after `window` seconds.
 */
export function valkeyRateLimitStorage(redis: Redis, prefix = "zerodot:auth-rl:") {
  return {
    async consume(key: string, rule: { window: number; max: number }) {
      const result = await redis.eval(CONSUME, 1, `${prefix}${key}`, String(rule.window));
      const [count = 0, ttl = rule.window] = Array.isArray(result) ? result.map(Number) : [];
      if (count <= rule.max) return { allowed: true, retryAfter: null };
      return { allowed: false, retryAfter: Math.max(1, ttl) };
    },
  };
}
