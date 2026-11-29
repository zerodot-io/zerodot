// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { executeGraph, type NodeEndEvent } from "./execute";
import {
  type KeyValueStore,
  KV_MAX_KEY_LENGTH,
  KV_MAX_LIST_ITEMS,
  KV_MAX_VALUE_BYTES,
  memoryKeyValueStore,
  rangeOf,
} from "./kv";
import { createRegistry, defineNode, defineSupplyNode } from "./node";

describe("memoryKeyValueStore", () => {
  it("sets, gets, and deletes values", async () => {
    const kv = memoryKeyValueStore();
    assert.equal(await kv.get("a"), null);
    await kv.set("a", "1");
    assert.equal(await kv.get("a"), "1");
    await kv.delete("a");
    assert.equal(await kv.get("a"), null);
  });

  it("pushes, reads, and replaces lists, and keeps only the newest items", async () => {
    const kv = memoryKeyValueStore();
    await kv.listPush("l", ["1", "2", "3"], { maxItems: 2 });
    assert.deepEqual(await kv.listRange("l"), ["2", "3"]);
    await kv.listPush("l", ["4"]);
    assert.deepEqual(await kv.listRange("l", -2), ["3", "4"]);
    await kv.listReplace("l", ["x"]);
    assert.deepEqual(await kv.listRange("l"), ["x"]);
    await kv.listReplace("l", []);
    assert.deepEqual(await kv.listRange("l"), []);
  });

  it("lets a key go after its time to live, and each write sets it again", async () => {
    let now = 0;
    const kv = memoryKeyValueStore(() => now);
    await kv.set("a", "1", { ttlSeconds: 10 });
    now = 9_000;
    await kv.listPush("l", ["1"], { ttlSeconds: 10 });
    now = 11_000;
    assert.equal(await kv.get("a"), null);
    assert.deepEqual(await kv.listRange("l"), ["1"]);
  });

  it("refuses bad keys, large values, and the wrong type", async () => {
    const kv = memoryKeyValueStore();
    await assert.rejects(kv.get(""), /empty/);
    await assert.rejects(kv.get("k".repeat(KV_MAX_KEY_LENGTH + 1)), /at most/);
    await assert.rejects(kv.set("a", "x".repeat(KV_MAX_VALUE_BYTES + 1)), /at most/);
    await kv.set("a", "1");
    await assert.rejects(kv.listRange("a"), /not a list/);
    await kv.listPush("l", ["1"]);
    await assert.rejects(kv.get("l"), /is a list/);
  });

  it("never keeps more than the most list items", async () => {
    const kv = memoryKeyValueStore();
    const many = Array.from({ length: KV_MAX_LIST_ITEMS + 5 }, (_, i) => String(i));
    await kv.listPush("l", many, { maxItems: 1_000_000 });
    assert.equal((await kv.listRange("l")).length, KV_MAX_LIST_ITEMS);
  });
});

describe("rangeOf", () => {
  it("counts as Redis LRANGE", () => {
    const items = [0, 1, 2, 3];
    assert.deepEqual(rangeOf(items), [0, 1, 2, 3]);
    assert.deepEqual(rangeOf(items, 1, 2), [1, 2]);
    assert.deepEqual(rangeOf(items, -2), [2, 3]);
    assert.deepEqual(rangeOf(items, -10, 1), [0, 1]);
    assert.deepEqual(rangeOf(items, 3, 1), []);
    assert.deepEqual(rangeOf(items, 0, 10), [0, 1, 2, 3]);
  });
});

describe("kv in node contexts", () => {
  const trigger = defineNode({
    type: "trigger.test",
    label: "Trigger",
    category: "trigger",
    icon: "CircleIcon",
    config: z.object({}),
    defaultConfig: {},
    ports: { in: [], out: ["out"] },
    run: ({ input }) => ({ port: "out", data: input }),
  });
  const counter = defineSupplyNode({
    type: "test.counter",
    label: "Counter",
    category: "core",
    icon: "CircleIcon",
    config: z.object({}),
    defaultConfig: {},
    supplies: "test.count",
    supply:
      ({ kv }) =>
      async () => {
        if (!kv) return "none";
        await kv.listPush("hits", ["supply"]);
        return (await kv.listRange("hits")).join(",");
      },
  });
  const host = defineNode({
    type: "test.host",
    label: "Host",
    category: "core",
    icon: "CircleIcon",
    config: z.object({}),
    defaultConfig: {},
    ports: { in: ["in"], out: ["out"] },
    supplyPorts: [{ name: "count", kind: "test.count", label: "Count", required: true }],
    run: async ({ supplies, kv }) => {
      await kv?.listPush("hits", ["run"]);
      const count = supplies?.count as () => Promise<string>;
      return { port: "out", data: await count() };
    },
  });
  const registry = createRegistry([trigger, counter, host]);
  const node = (id: string, type: string) => ({
    id,
    type,
    name: id,
    position: { x: 0, y: 0 },
    config: {},
    credentialId: null,
    pinned: null,
    onError: "fail" as const,
  });
  const run = async (kv?: KeyValueStore) => {
    const ends: NodeEndEvent[] = [];
    await executeGraph({
      graph: {
        schema: 1,
        nodes: [node("t", "trigger.test"), node("h", "test.host"), node("c", "test.counter")],
        edges: [
          { id: "e1", from: "t", fromPort: "out", to: "h", toPort: "in" },
          { id: "e2", from: "c", fromPort: "supply", to: "h", toPort: "supply:count" },
        ],
      },
      registry,
      triggerInput: {},
      mode: "production",
      signal: new AbortController().signal,
      hooks: [{ afterNode: (event) => void ends.push(event) }],
      ...(kv ? { kv } : {}),
    });
    return ends.find((end) => end.node.id === "h")?.output;
  };

  it("gives the store to steps and supply nodes, and null without one", async () => {
    const kv = memoryKeyValueStore();
    assert.equal(await run(kv), "run,supply");
    assert.equal(await run(kv), "run,supply,run,supply");
    assert.equal(await run(), "none");
  });
});
