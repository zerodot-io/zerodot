// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { executeGraph, type Graph } from "@zerodot/engine";
import { registry } from "./index";
import { evaluateCondition } from "./logic-if";

const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({
  id,
  type,
  name: id,
  position: { x: 0, y: 0 },
  config,
  credentialId: null,
  pinned: null,
  onError: "fail" as const,
});
const edge = (from: string, fromPort: string, to: string) => ({
  id: `${from}-${fromPort}-${to}`,
  from,
  fromPort,
  to,
  toPort: "in",
});

/** trigger -> if; true -> yes; false -> no. Returns the ids of the nodes that ran. */
async function ran(condition: unknown, triggerInput: unknown) {
  const graph: Graph = {
    schema: 1,
    nodes: [
      node("t", "trigger.manual"),
      node("if", "logic.if", { condition }),
      node("yes", "data.set", { fields: { a: 1 }, keepInput: true }),
      node("no", "data.set", { fields: { a: 2 }, keepInput: true }),
    ],
    edges: [edge("t", "out", "if"), edge("if", "true", "yes"), edge("if", "false", "no")],
  };
  const ids: string[] = [];
  const result = await executeGraph({
    graph,
    registry,
    triggerInput,
    mode: "production",
    signal: new AbortController().signal,
    hooks: [{ afterNode: (e) => void (e.status === "succeeded" && ids.push(e.node.id)) }],
  });
  return { result, ids };
}

describe("logic.if through the engine", () => {
  it("runs a legacy expression string", async () => {
    const { ids } = await ran("{{ $input.status == 200 }}", { status: 200 });
    assert.ok(ids.includes("yes") && !ids.includes("no"));
  });

  it("runs a group with and", async () => {
    const group = (n: number) => ({
      combinator: "and",
      conditions: ["{{ $input.a > 1 }}", `{{ $input.b == ${n} }}`],
    });
    assert.ok((await ran(group(2), { a: 2, b: 2 })).ids.includes("yes"));
    assert.ok((await ran(group(3), { a: 2, b: 2 })).ids.includes("no"));
  });

  it("runs a group with or", async () => {
    const group = { combinator: "or", conditions: ["{{ $input.a > 5 }}", "{{ $input.b == 2 }}"] };
    assert.ok((await ran(group, { a: 2, b: 2 })).ids.includes("yes"));
    assert.ok((await ran(group, { a: 2, b: 3 })).ids.includes("no"));
  });

  it("stops at the first false condition of an and group", async () => {
    const group = {
      combinator: "and",
      conditions: ["{{ $input.a != null }}", "{{ $input.a.b > 1 }}"],
    };
    const { result, ids } = await ran(group, { a: null });
    assert.equal(result.status, "succeeded");
    assert.ok(ids.includes("no"));
  });

  it("stops at the first true condition of an or group", async () => {
    const group = {
      combinator: "or",
      conditions: ["{{ $input.a == null }}", "{{ $input.a.b > 1 }}"],
    };
    const { result, ids } = await ran(group, { a: null });
    assert.equal(result.status, "succeeded");
    assert.ok(ids.includes("yes"));
  });

  it("fails on the bad condition", async () => {
    const group = { combinator: "and", conditions: ["{{ true }}", "{{ $input.a.b > 1 }}"] };
    const { result } = await ran(group, { a: null });
    assert.equal(result.status, "failed");
    assert.match(result.error?.message ?? "", /Cannot read "b" of null/);
  });

  it("fails on a group that is not valid", async () => {
    const { result } = await ran({ combinator: "xor", conditions: ["{{ true }}"] }, {});
    assert.equal(result.status, "failed");
    assert.match(result.error?.message ?? "", /not valid/);
  });
});

describe("evaluateCondition", () => {
  const scope = {};
  it("is false with no conditions and skips blank items", () => {
    assert.equal(evaluateCondition({ combinator: "and", conditions: [] }, scope), false);
    assert.equal(evaluateCondition({ combinator: "or", conditions: [""] }, scope), false);
    assert.equal(
      evaluateCondition({ combinator: "and", conditions: ["", "{{ true }}"] }, scope),
      true,
    );
    assert.equal(
      evaluateCondition({ combinator: "or", conditions: ["  ", "{{ false }}"] }, scope),
      false,
    );
  });

  it("keeps the old shapes", () => {
    assert.equal(evaluateCondition(undefined, scope), false);
    assert.equal(evaluateCondition(true, scope), true);
    assert.equal(evaluateCondition("{{ 1 == 1 }}", scope), true);
    assert.equal(evaluateCondition("", scope), false);
  });

  it("throws for an object that is not a group", () => {
    assert.throws(() => evaluateCondition({ conditions: [true] }, scope), /not valid/);
    assert.throws(
      () => evaluateCondition({ combinator: "xor", conditions: [] }, scope),
      /not valid/,
    );
    assert.throws(() => evaluateCondition([true], scope), /not valid/);
  });
});
