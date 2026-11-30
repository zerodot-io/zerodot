// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shallowEqual } from "./use-stable";

describe("shallowEqual", () => {
  it("compares primitives with Object.is", () => {
    assert.equal(shallowEqual(1, 1), true);
    assert.equal(shallowEqual(Number.NaN, Number.NaN), true);
    assert.equal(shallowEqual(1, 2), false);
    assert.equal(shallowEqual(null, undefined), false);
  });

  it("compares arrays item by item", () => {
    const o = {};
    assert.equal(shallowEqual([1, o], [1, o]), true);
    assert.equal(shallowEqual([1], [1, 2]), false);
    assert.equal(shallowEqual([{}], [{}]), false);
  });

  it("compares plain objects value by value", () => {
    const o = {};
    assert.equal(shallowEqual({ a: 1, b: o }, { b: o, a: 1 }), true);
    assert.equal(shallowEqual({ a: 1 }, { a: 1, b: 2 }), false);
    assert.equal(shallowEqual({ a: undefined }, { b: undefined }), false);
  });

  it("does not mix arrays and objects", () => {
    assert.equal(shallowEqual([], {}), false);
    assert.equal(shallowEqual(null, {}), false);
  });
});
