// SPDX-License-Identifier: AGPL-3.0-only

import { type Graph, type NodeRegistry, visibleCredentialTypes } from "@zerodot/engine";

export type MissingCredential = {
  nodeId: string;
  nodeName: string;
  nodeType: string;
  /** The type to add. The first type that applies for the config of the node. */
  credentialType: string;
  /** Every type that applies. The node accepts a credential of any of them. */
  credentialTypes: string[];
  /** `none`: no credential is set. `gone`: the credential does not exist in the project. */
  reason: "none" | "gone";
};

/**
 * Nodes that need a credential and have none. A node needs one when its definition has
 * credential types that apply for its config and is not `credentialOptional`. A node with a
 * `credentialExpression` is skipped: the credential is only known at run time. So is a
 * deactivated node. `existing` has the ids of the credentials of the project.
 */
export function findMissingCredentials(
  graph: Graph,
  registry: NodeRegistry,
  existing: ReadonlySet<string>,
): MissingCredential[] {
  const out: MissingCredential[] = [];
  for (const node of graph.nodes) {
    if (node.disabled || node.credentialExpression) continue;
    const definition = registry.get(node.type);
    if (!definition?.credentialTypes?.length || definition.credentialOptional) continue;
    const applies = visibleCredentialTypes(
      definition.credentialTypes,
      definition.credentialRules,
      (key) => node.config[key],
    );
    const first = applies[0];
    if (!first) continue;
    if (node.credentialId && existing.has(node.credentialId)) continue;
    out.push({
      nodeId: node.id,
      nodeName: node.name,
      nodeType: node.type,
      credentialType: first,
      credentialTypes: applies,
      reason: node.credentialId ? "gone" : "none",
    });
  }
  return out;
}

/** True when a node of `type` accepts a credential of `credentialType`. */
export function nodeAcceptsCredential(
  registry: NodeRegistry,
  nodeType: string,
  credentialType: string,
): boolean {
  return registry.get(nodeType)?.credentialTypes?.includes(credentialType) === true;
}
