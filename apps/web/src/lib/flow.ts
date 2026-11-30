// SPDX-License-Identifier: AGPL-3.0-only

import type { Edge, Node } from "@xyflow/react";
import { actionOf, type Graph, type GraphNode, graphSchema, isSupplyEdge } from "@zerodot/engine";
import {
  type CredentialTypeCatalogEntry,
  catalog,
  mergeCatalog,
  mergeCredentialTypeCatalog,
  type NodeCatalogEntry,
} from "@zerodot/nodes";

export type NodeRunStatus = "idle" | "running" | "waiting" | "succeeded" | "failed" | "skipped";

export type ZerodotFlowNode = Node<{ graphNode: GraphNode }, "zerodot">;

export const catalogByType = new Map<string, NodeCatalogEntry>(catalog.map((c) => [c.type, c]));

/** Adds the nodes and credential types that the server has and the browser bundle does not. */
export function addServerCatalog(extra: { nodes: unknown; credentialTypes: unknown }) {
  const nodes = extra.nodes as NodeCatalogEntry[];
  mergeCatalog(nodes);
  mergeCredentialTypeCatalog(extra.credentialTypes as CredentialTypeCatalogEntry[]);
  for (const entry of nodes) catalogByType.set(entry.type, entry);
}

/**
 * The plus button under a supply port holds a second handle, so a drag can start from it. Its id
 * is the port handle id and this suffix. An edge always uses the port handle id.
 */
export const ADD_HANDLE_SUFFIX = "#add";

/** The port handle id of a handle id: the plus button handle gives its port handle. */
export function portHandle<T extends string | null | undefined>(handle: T): T {
  return (
    typeof handle === "string" && handle.endsWith(ADD_HANDLE_SUFFIX)
      ? handle.slice(0, -ADD_HANDLE_SUFFIX.length)
      : handle
  ) as T;
}

/** True for an edge from a supply node into a supply port. It carries no data. */
export const isSupplyFlowEdge = (edge: Pick<Edge, "sourceHandle" | "targetHandle">) =>
  isSupplyEdge({ fromPort: edge.sourceHandle ?? "out", toPort: edge.targetHandle ?? "in" });

/**
 * Where a supply port sits along the bottom of its node, from 0 (left) to 1 (right). One port
 * sits in the middle. With more, the first one (the main supply) sits on the left, and the others
 * sit together on the right.
 */
export function supplyPortX(index: number, count: number): number {
  if (count <= 1) return 0.5;
  if (index === 0) return 0.18;
  const first = count === 2 ? 0.7 : 0.6;
  const last = 0.84;
  return count === 2 ? first : first + ((last - first) * (index - 1)) / (count - 2);
}

/**
 * Supply nodes and tools are no steps, so a run gives them no status. They take the status of the
 * node they supply while it runs or after it succeeded, so the run shows the whole chain.
 */
export function withSupplyStatuses(
  statuses: Record<string, NodeRunStatus>,
  edges: Pick<Edge, "source" | "target" | "sourceHandle" | "targetHandle">[],
): Record<string, NodeRunStatus> {
  const next = { ...statuses };
  for (const edge of edges) {
    if (!isSupplyFlowEdge(edge) || statuses[edge.source]) continue;
    const parent = statuses[edge.target];
    if (parent === "running" || parent === "waiting" || parent === "succeeded") {
      next[edge.source] = parent;
    }
  }
  return next;
}

export function toFlow(graph: Graph): { nodes: ZerodotFlowNode[]; edges: Edge[] } {
  return {
    nodes: graph.nodes.map((n) => ({
      id: n.id,
      type: "zerodot",
      position: n.position,
      data: { graphNode: n },
    })),
    edges: graph.edges.map((e) => ({
      id: e.id,
      type: "zerodot",
      source: e.from,
      sourceHandle: e.fromPort,
      target: e.to,
      targetHandle: e.toPort,
    })),
  };
}

export function toGraph(nodes: ZerodotFlowNode[], edges: Edge[]): Graph {
  return {
    schema: 1,
    nodes: nodes.map((n) => ({ ...n.data.graphNode, position: n.position })),
    edges: edges.map((e) => ({
      id: e.id,
      from: e.source,
      fromPort: e.sourceHandle ?? "out",
      to: e.target,
      toPort: e.targetHandle ?? "in",
    })),
  };
}

type CachedNode = { x: number; y: number; json: string };

// The JSON of a node by its graph node object. Moving a node keeps the object, so a drag reuses it.
const nodeJson = new WeakMap<GraphNode, CachedNode>();
let lastEdges: Edge[] | null = null;
let lastEdgesJson = "[]";

/**
 * Gives exactly `JSON.stringify(toGraph(nodes, edges))`. It skips the work for nodes that did not
 * change, so a big pinned value is not stringified again on each drag frame.
 */
export function graphJson(nodes: ZerodotFlowNode[], edges: Edge[]): string {
  const parts: string[] = [];
  for (const n of nodes) {
    const graphNode = n.data.graphNode;
    const { x, y } = n.position;
    let cached = nodeJson.get(graphNode);
    if (!cached || cached.x !== x || cached.y !== y) {
      cached = { x, y, json: JSON.stringify({ ...graphNode, position: n.position }) };
      nodeJson.set(graphNode, cached);
    }
    parts.push(cached.json);
  }
  if (edges !== lastEdges) {
    lastEdgesJson = JSON.stringify(
      edges.map((e) => ({
        id: e.id,
        from: e.source,
        fromPort: e.sourceHandle ?? "out",
        to: e.target,
        toPort: e.targetHandle ?? "in",
      })),
    );
    lastEdges = edges;
  }
  return `{"schema":1,"nodes":[${parts.join(",")}],"edges":${lastEdgesJson}}`;
}

export function parseGraph(raw: unknown): Graph {
  return graphSchema.parse(raw);
}

/** A name that no other node uses: "HTTP Request", "HTTP Request 2", ... */
export function uniqueName(base: string, taken: Iterable<string>): string {
  const names = new Set(taken);
  if (!names.has(base)) return base;
  let n = 2;
  while (names.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

export function newNode(
  type: string,
  existing: ZerodotFlowNode[],
  config: Record<string, unknown> = {},
): ZerodotFlowNode {
  const entry = catalogByType.get(type);
  if (!entry) throw new Error(`Unknown node type "${type}"`);
  const last = existing.at(-1);
  // A node added for one action is named after it, for example "Create spreadsheet".
  const action = Object.keys(config).length > 0 ? actionOf(entry, config) : undefined;
  const graphNode: GraphNode = {
    id: `n_${crypto.randomUUID().slice(0, 8)}`,
    type,
    name: uniqueName(
      action?.label ?? entry.label,
      existing.map((n) => n.data.graphNode.name),
    ),
    position: last ? { x: last.position.x + 260, y: last.position.y } : { x: 40, y: 120 },
    config: {
      ...structuredClone((entry.defaultConfig ?? {}) as Record<string, unknown>),
      // A Webhook node starts with a path, so its URL is stable from the first test.
      ...(type === "trigger.webhook" ? { path: crypto.randomUUID() } : {}),
      ...config,
    },
    credentialId: null,
    pinned: null,
    onError: "fail",
  };
  return { id: graphNode.id, type: "zerodot", position: graphNode.position, data: { graphNode } };
}

/** The clipboard text for the selected nodes and the edges between them. Null if none selected. */
export function copyGraph(nodes: ZerodotFlowNode[], edges: Edge[]): string | null {
  const picked = nodes.filter((n) => n.selected);
  if (picked.length === 0) return null;
  const ids = new Set(picked.map((n) => n.id));
  const inside = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  return JSON.stringify(toGraph(picked, inside), null, 2);
}

/**
 * Nodes and edges from clipboard text, with new ids and names that do not clash with `existing`.
 * Null if the text is not a zerodot graph. The nodes move by `offset` so they do not hide the originals.
 */
export function pasteGraph(
  text: string,
  existing: ZerodotFlowNode[],
  offset = 40,
): { nodes: ZerodotFlowNode[]; edges: Edge[] } | null {
  let graph: Graph;
  try {
    graph = graphSchema.parse(JSON.parse(text));
  } catch {
    return null;
  }
  if (graph.nodes.length === 0) return null;
  return placeGraph(graph, existing, { x: offset, y: offset });
}

/**
 * The nodes and edges of a graph for the canvas, with new ids and names that do not clash with
 * `existing`. Each node moves by `shift`. The new nodes are selected.
 */
export function placeGraph(
  graph: Graph,
  existing: ZerodotFlowNode[],
  shift: { x: number; y: number },
): { nodes: ZerodotFlowNode[]; edges: Edge[] } {
  const idMap = new Map(graph.nodes.map((n) => [n.id, `n_${crypto.randomUUID().slice(0, 8)}`]));
  const names = existing.map((n) => n.data.graphNode.name);
  const nodes = graph.nodes.map((n): ZerodotFlowNode => {
    const name = uniqueName(n.name, names);
    names.push(name);
    const id = idMap.get(n.id) ?? n.id;
    const position = { x: n.position.x + shift.x, y: n.position.y + shift.y };
    return {
      id,
      type: "zerodot",
      position,
      selected: true,
      data: { graphNode: { ...n, id, name, position } },
    };
  });
  const edges: Edge[] = graph.edges.flatMap((e) => {
    const source = idMap.get(e.from);
    const target = idMap.get(e.to);
    if (!source || !target) return [];
    return [
      {
        id: `e_${crypto.randomUUID().slice(0, 8)}`,
        type: "zerodot",
        source,
        sourceHandle: e.fromPort,
        target,
        targetHandle: e.toPort,
      },
    ];
  });
  return { nodes, edges };
}
