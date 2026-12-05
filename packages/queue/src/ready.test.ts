// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkReady } from "./ready";

test("ready when all checks pass", async () => {
  assert.equal(await checkReady([async () => 1, async () => 2]), true);
});

test("not ready when one check fails", async () => {
  const fail = async () => {
    throw new Error("down");
  };
  assert.equal(await checkReady([async () => 1, fail]), false);
});

test("not ready when a check does not return in time", async () => {
  let release: () => void = () => {};
  const slow = () => new Promise<void>((resolve) => (release = resolve));
  assert.equal(await checkReady([slow], 20), false);
  release();
});
