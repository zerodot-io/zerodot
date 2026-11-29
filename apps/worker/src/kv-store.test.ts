// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import { createConnection } from "@zerodot/queue";
import { valkeyKeyValueStore } from "./kv-store";

const valkeyUrl = process.env.VALKEY_URL;

describe("valkeyKeyValueStore", { skip: !valkeyUrl }, () => {
  const redis = createConnection(valkeyUrl ?? "redis://unused");
  const workflowId = randomUUID();
  const kv = valkeyKeyValueStore(redis, { organizationId: "o1", workflowId });
  const other = valkeyKeyValueStore(redis, { organizationId: "o1", workflowId: randomUUID() });
  after(async () => {
    for (const key of ["a", "l"]) await kv.delete(key);
    redis.disconnect();
  });

  it("keeps values and lists for one workflow, with a time to live", async () => {
    await kv.set("a", "1", { ttlSeconds: 60 });
    assert.equal(await kv.get("a"), "1");
    assert.equal(await other.get("a"), null);
    const ttl = await redis.ttl(`zerodot:kv:o1:${workflowId}:a`);
    assert.ok(ttl > 0 && ttl <= 60);

    await kv.listPush("l", ["1", "2", "3"], { maxItems: 2 });
    assert.deepEqual(await kv.listRange("l"), ["2", "3"]);
    assert.deepEqual(await kv.listRange("l", -1), ["3"]);
    assert.deepEqual(await other.listRange("l"), []);
    assert.ok((await redis.ttl(`zerodot:kv:o1:${workflowId}:l`)) > 0);

    await kv.listReplace("l", ["x", "y"]);
    assert.deepEqual(await kv.listRange("l"), ["x", "y"]);
    await kv.listReplace("l", []);
    assert.deepEqual(await kv.listRange("l"), []);
    await kv.delete("a");
    assert.equal(await kv.get("a"), null);
  });

  it("refuses an empty key", async () => {
    await assert.rejects(kv.get(""), /empty/);
  });
});
