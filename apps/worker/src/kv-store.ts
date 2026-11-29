// SPDX-License-Identifier: AGPL-3.0-only
import { checkKey, checkValues, type KeyValueStore, maxItemsOf, ttlOf } from "@zerodot/engine";
import type { Redis } from "ioredis";

/** The Valkey commands that the store uses. A test can fake them. */
export type KeyValueClient = Pick<Redis, "get" | "set" | "del" | "lrange" | "multi">;

/**
 * The key-value store of one workflow in Valkey. All workers share it. The Valkey key starts with
 * the organization and the workflow, so a workflow cannot read the keys of another one. Each
 * write sets the time to live again.
 */
export function valkeyKeyValueStore(
  redis: KeyValueClient,
  scope: { organizationId: string; workflowId: string },
): KeyValueStore {
  const prefix = `zerodot:kv:${scope.organizationId}:${scope.workflowId}:`;
  const keyOf = (key: string) => prefix + checkKey(key);
  const exec = async (multi: ReturnType<KeyValueClient["multi"]>) => {
    const results = (await multi.exec()) ?? [];
    for (const [error] of results) if (error) throw error;
  };
  return {
    async get(key) {
      return redis.get(keyOf(key));
    },
    async set(key, value, options) {
      checkValues([value]);
      await redis.set(keyOf(key), value, "EX", ttlOf(options));
    },
    async delete(key) {
      await redis.del(keyOf(key));
    },
    async listPush(key, values, options) {
      checkValues(values);
      if (values.length === 0) return;
      const full = keyOf(key);
      await exec(
        redis
          .multi()
          .rpush(full, ...values)
          .ltrim(full, -maxItemsOf(options), -1)
          .expire(full, ttlOf(options)),
      );
    },
    async listRange(key, start = 0, stop = -1) {
      return redis.lrange(keyOf(key), start, stop);
    },
    async listReplace(key, values, options) {
      checkValues(values);
      const full = keyOf(key);
      const multi = redis.multi().del(full);
      if (values.length > 0) {
        multi.rpush(full, ...values.slice(-maxItemsOf(options))).expire(full, ttlOf(options));
      }
      await exec(multi);
    },
  };
}
