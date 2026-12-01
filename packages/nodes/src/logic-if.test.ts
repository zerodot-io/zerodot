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
async function ran(
  condition: unknown,
  triggerInput: unknown,
  extra: { env?: Record<string, string>; variables?: Record<string, unknown> } = {},
) {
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
    ...extra,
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

  it("reads $env and $vars in a legacy string and in a group", async () => {
    const extra = { env: { FOO: "x" }, variables: { limit: 5 } };
    assert.ok((await ran('{{ $env.FOO == "x" }}', {}, extra)).ids.includes("yes"));
    const group = {
      combinator: "and",
      conditions: ['{{ $env.FOO == "x" }}', "{{ $vars.limit == 5 }}"],
    };
    assert.ok((await ran(group, {}, extra)).ids.includes("yes"));
    assert.ok((await ran(group, {}, { ...extra, env: { FOO: "y" } })).ids.includes("no"));
  });

  it("evaluates every row, so a row can fail", async () => {
    const group = {
      combinator: "and",
      conditions: ["{{ $input.a != null }}", "{{ $input.a.b > 1 }}"],
    };
    assert.equal((await ran(group, { a: null })).result.status, "failed");
    const guarded = "{{ $input.a != null && $input.a.b > 1 }}";
    assert.ok((await ran(guarded, { a: null })).ids.includes("no"));
  });

  it("fails on the bad condition", async () => {
    const group = { combinator: "and", conditions: ["{{ true }}", "{{ $input.a.b > 1 }}"] };
    const { result } = await ran(group, { a: null });
    assert.equal(result.status, "failed");
    assert.match(result.error?.message ?? "", /Cannot read "b" of null/);
  });

  it("fails on a group that is not valid", async () => {
    const { result } = await ran({ combinator: "xor", conditions: [true] }, {});
    assert.equal(result.status, "failed");
    assert.match(result.error?.message ?? "", /not valid/);
  });
});

describe("evaluateCondition", () => {
  it("is false with no conditions and skips blank items", () => {
    assert.equal(evaluateCondition({ combinator: "and", conditions: [] }), false);
    assert.equal(evaluateCondition({ combinator: "or", conditions: [""] }), false);
    assert.equal(evaluateCondition({ combinator: "and", conditions: ["", true] }), true);
    assert.equal(evaluateCondition({ combinator: "or", conditions: ["  ", false] }), false);
  });

  it("keeps the old shapes", () => {
    assert.equal(evaluateCondition(undefined), false);
    assert.equal(evaluateCondition(true), true);
    assert.equal(evaluateCondition("yes"), true);
    assert.equal(evaluateCondition(""), false);
  });

  it("throws for an object that is not a group", () => {
    assert.throws(() => evaluateCondition({ conditions: [true] }), /not valid/);
    assert.throws(() => evaluateCondition({ combinator: "xor", conditions: [] }), /not valid/);
    assert.throws(() => evaluateCondition([true]), /not valid/);
  });
});
