// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { createConnection } from "@zerodot/queue";
import { valkeyRateLimitStorage } from "./auth-rate-limit";

const url = process.env.VALKEY_URL;

describe("auth rate limit in Valkey", { skip: !url }, () => {
  const redis = createConnection(url ?? "redis://unused");
  const storage = valkeyRateLimitStorage(redis, `test:${crypto.randomUUID()}:`);
  after(() => redis.quit());

  it("allows `max` calls, then refuses with a retry time", async () => {
    const rule = { window: 30, max: 2 };
    assert.equal((await storage.consume("a", rule)).allowed, true);
    assert.equal((await storage.consume("a", rule)).allowed, true);
    const third = await storage.consume("a", rule);
    assert.equal(third.allowed, false);
    assert.ok((third.retryAfter ?? 0) >= 1 && (third.retryAfter ?? 0) <= 30);
  });

  it("counts each key alone", async () => {
    const rule = { window: 30, max: 1 };
    assert.equal((await storage.consume("x", rule)).allowed, true);
    assert.equal((await storage.consume("y", rule)).allowed, true);
  });
});
