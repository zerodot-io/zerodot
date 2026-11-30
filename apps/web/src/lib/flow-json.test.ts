// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Edge } from "@xyflow/react";
import type { GraphNode } from "@zerodot/engine";
import { graphJson, toGraph, type ZerodotFlowNode } from "./flow";

function graphNode(id: string, extra: Partial<GraphNode> = {}): GraphNode {
  return {
    id,
    type: "action.noop",
    name: id,
    position: { x: 0, y: 0 },
    config: { a: 1 },
    credentialId: null,
    pinned: null,
    onError: "fail",
    ...extra,
  };
}

function flowNode(g: GraphNode, x = 10, y = 20): ZerodotFlowNode {
  return { id: g.id, type: "zerodot", position: { x, y }, data: { graphNode: g } };
}

const same = (nodes: ZerodotFlowNode[], edges: Edge[]) =>
  assert.equal(graphJson(nodes, edges), JSON.stringify(toGraph(nodes, edges)));

describe("graphJson", () => {
  it("matches an empty graph", () => {
    same([], []);
  });

  it("matches nodes with pinned data", () => {
    const g = graphNode("a", { pinned: { port: "out", data: [{ x: 1 }, { y: [1, 2, null] }] } });
    same([flowNode(g), flowNode(graphNode("b"))], []);
  });

  it("matches after a move with the same graph node", () => {
    const g = graphNode("a", { pinned: { port: "out", data: { big: "x" } } });
    const edges: Edge[] = [];
    same([flowNode(g, 1, 2)], edges);
    same([flowNode(g, 300, 400)], edges);
    same([flowNode(g, 1, 2)], edges);
  });

  it("matches after the graph node changes", () => {
    const g = graphNode("a");
    same([flowNode(g)], []);
    same([flowNode({ ...g, name: "new", config: { b: 2 } })], []);
  });

  it("matches edges with null handles", () => {
    const edges: Edge[] = [
      { id: "e1", source: "a", target: "b", sourceHandle: null, targetHandle: null },
      { id: "e2", source: "a", target: "b", sourceHandle: "x", targetHandle: "y" },
      { id: "e3", source: "b", target: "a" },
    ];
    const nodes = [flowNode(graphNode("a")), flowNode(graphNode("b"))];
    same(nodes, edges);
    same(nodes, [...edges, { id: "e4", source: "a", target: "a" }]);
  });

  it("matches a graph node with undefined fields", () => {
    const g = graphNode("a", { toolDescription: undefined, name: "n" });
    same([flowNode(g)], []);
  });
});
