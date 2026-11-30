// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createKeyedStore } from "./keyed-store";

describe("createKeyedStore", () => {
  it("notifies only the keys that changed", () => {
    const store = createKeyedStore<string>();
    store.set({ a: "x", b: "y" });
    const calls: string[] = [];
    store.subscribe("a", () => calls.push("a"));
    store.subscribe("b", () => calls.push("b"));
    store.set({ a: "x", b: "z" });
    assert.deepEqual(calls, ["b"]);
    assert.equal(store.get("b"), "z");
  });

  it("notifies a new key and a removed key", () => {
    const store = createKeyedStore<number>();
    store.set({ a: 1 });
    const calls: string[] = [];
    store.subscribe("a", () => calls.push("a"));
    store.subscribe("c", () => calls.push("c"));
    store.set({ c: 3 });
    assert.deepEqual(calls.sort(), ["a", "c"]);
    assert.equal(store.get("a"), undefined);
    assert.equal(store.get("c"), 3);
  });

  it("stops after unsubscribe", () => {
    const store = createKeyedStore<number>();
    let count = 0;
    const off = store.subscribe("a", () => count++);
    store.set({ a: 1 });
    off();
    store.set({ a: 2 });
    assert.equal(count, 1);
  });
});
