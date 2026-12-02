// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { jsonbText } from "./scoped-runs";

describe("jsonbText", () => {
  it("removes NUL characters", () => {
    assert.equal(jsonbText({ x: "a\u0000b" }), '{"x":"ab"}');
  });

  it("keeps a literal backslash before u0000", () => {
    assert.equal(jsonbText("a\\u0000b"), JSON.stringify("a\\u0000b"));
  });
});
