// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Graph, graphSchema } from "@zerodot/engine";
import { registry } from "./index";
import { findMissingCredentials, nodeAcceptsCredential } from "./missing-credentials";

const graphOf = (...nodes: Record<string, unknown>[]): Graph =>
  graphSchema.parse({
    schema: 1,
    nodes: nodes.map((n, i) => ({
      id: `n${i}`,
      name: `Node ${i}`,
      position: { x: 0, y: 0 },
      ...n,
    })),
    edges: [],
  });

describe("findMissingCredentials", () => {
  it("lists a node whose credential type applies and that has no credential", () => {
    const graph = graphOf({ type: "trigger.webhook", config: { authentication: "basic" } });
    const [found, ...rest] = findMissingCredentials(graph, registry, new Set());
    assert.equal(rest.length, 0);
    assert.equal(found?.credentialType, "http.basic");
    assert.equal(found?.reason, "none");
    assert.equal(found?.nodeId, "n0");
  });

  it("uses the credential type that the config selects", () => {
    const graph = graphOf({ type: "trigger.webhook", config: { authentication: "jwt" } });
    assert.equal(findMissingCredentials(graph, registry, new Set())[0]?.credentialType, "jwt.auth");
  });

  it("skips a node whose credential types do not apply", () => {
    const graph = graphOf({ type: "trigger.webhook", config: { authentication: "none" } });
    assert.deepEqual(findMissingCredentials(graph, registry, new Set()), []);
  });

  it("skips a node that works without a credential", () => {
    const graph = graphOf({ type: "http.request", config: { method: "GET", url: "https://x.y" } });
    assert.deepEqual(findMissingCredentials(graph, registry, new Set()), []);
  });

  it("skips a node with an expression, a deactivated node, and a node with no credential type", () => {
    const graph = graphOf(
      {
        type: "trigger.webhook",
        config: { authentication: "basic" },
        credentialExpression: "{{ $vars.x }}",
      },
      { type: "trigger.webhook", config: { authentication: "basic" }, disabled: true },
      { type: "trigger.manual", config: {} },
    );
    assert.deepEqual(findMissingCredentials(graph, registry, new Set()), []);
  });

  it("accepts a credential that exists and flags one that is gone", () => {
    const graph = graphOf({
      type: "trigger.webhook",
      config: { authentication: "basic" },
      credentialId: "c1",
    });
    assert.deepEqual(findMissingCredentials(graph, registry, new Set(["c1"])), []);
    assert.equal(findMissingCredentials(graph, registry, new Set(["c2"]))[0]?.reason, "gone");
  });

  it("checks that a node accepts a credential type", () => {
    assert.equal(nodeAcceptsCredential(registry, "trigger.webhook", "http.basic"), true);
    assert.equal(nodeAcceptsCredential(registry, "trigger.webhook", "http.bearer"), false);
    assert.equal(nodeAcceptsCredential(registry, "nope", "http.basic"), false);
  });
});
