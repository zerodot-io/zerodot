// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Graph, graphSchema } from "@zerodot/engine";
import {
  clampWaitSeconds,
  createWaitCounter,
  NEXT_READY,
  NEXT_WAIT,
  nextStep,
  uninstalledTypes,
} from "./setup-status";

const node = (id: string, type: string) => ({
  id,
  type,
  name: id,
  position: { x: 0, y: 0 },
  config: {},
});
const graph = (...types: string[]): Graph =>
  graphSchema.parse({
    schema: 1,
    nodes: types.map((type, i) => node(`n${i}`, type)),
    edges: [],
  });

describe("uninstalledTypes", () => {
  it("is empty when every type is known", () => {
    assert.deepEqual(
      uninstalledTypes(graph("a", "b"), () => true),
      [],
    );
  });

  it("lists each unknown type once", () => {
    const known = new Set(["a"]);
    assert.deepEqual(
      uninstalledTypes(graph("a", "slack.send", "x", "slack.send"), (t) => known.has(t)),
      ["slack.send", "x"],
    );
  });

  it("is ready after the type is registered", () => {
    const known = new Set<string>();
    const g = graph("slack.send");
    assert.deepEqual(
      uninstalledTypes(g, (t) => known.has(t)),
      ["slack.send"],
    );
    known.add("slack.send");
    assert.deepEqual(
      uninstalledTypes(g, (t) => known.has(t)),
      [],
    );
  });
});

describe("clampWaitSeconds", () => {
  it("defaults to 45 and keeps 1 to 55", () => {
    assert.equal(clampWaitSeconds(undefined), 45);
    assert.equal(clampWaitSeconds(0), 1);
    assert.equal(clampWaitSeconds(-5), 1);
    assert.equal(clampWaitSeconds(30), 30);
    assert.equal(clampWaitSeconds(500), 55);
  });
});

describe("nextStep", () => {
  it("tells the agent what to do", () => {
    assert.equal(nextStep(true), NEXT_READY);
    assert.equal(nextStep(false), NEXT_WAIT);
    assert.match(NEXT_WAIT, /wait_for_setup/);
  });
});

describe("createWaitCounter", () => {
  it("caps the waits of one key and frees a slot on release", () => {
    const counter = createWaitCounter(2);
    const one = counter.acquire("k");
    const two = counter.acquire("k");
    assert.ok(one && two);
    assert.equal(counter.acquire("k"), null);
    assert.ok(counter.acquire("other"));
    one?.();
    one?.();
    assert.ok(counter.acquire("k"));
    assert.equal(counter.acquire("k"), null);
  });
});
