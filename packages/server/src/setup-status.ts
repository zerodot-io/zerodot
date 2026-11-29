// SPDX-License-Identifier: AGPL-3.0-only
import type { Graph } from "@zerodot/engine";

/** How long `wait_for_setup` waits, in seconds. */
export const WAIT_DEFAULT_SECONDS = 45;
export const WAIT_MIN_SECONDS = 1;
export const WAIT_MAX_SECONDS = 55;
/** The pause between two checks. */
export const WAIT_POLL_MS = 2_000;
/** Waits that one API key can have open at the same time in one process. */
export const WAIT_MAX_PER_KEY = 3;

export const clampWaitSeconds = (value: number | undefined): number =>
  Math.min(WAIT_MAX_SECONDS, Math.max(WAIT_MIN_SECONDS, Math.round(value ?? WAIT_DEFAULT_SECONDS)));

/** The node types of the graph that `has` does not know. Each type once, in graph order. */
export function uninstalledTypes(graph: Graph, has: (type: string) => boolean): string[] {
  return [...new Set(graph.nodes.map((node) => node.type))].filter((type) => !has(type));
}

export const NEXT_READY =
  "Setup is done. Call get_workflow: a credential link sets credentialId on the node by itself. If a node still has no credentialId, call list_credentials and set it. Then run test_workflow.";
export const NEXT_WAIT = "Not ready yet. Call wait_for_setup again.";

export const nextStep = (ready: boolean): string => (ready ? NEXT_READY : NEXT_WAIT);

/** The sentence for a node type that is not installed, when no package is known for it. */
export const plainTypeMessage = (type: string): string =>
  `Node type "${type}" is not installed. Call search_node_catalog to find a package, then give the user the installUrl.`;

/** Counts the waits of each key. A wait holds a request open, so the count is capped. */
export type WaitCounter = {
  /** Returns a release function, or null when the key has the maximum number of waits. */
  acquire(key: string): (() => void) | null;
};

export function createWaitCounter(max: number): WaitCounter {
  const open = new Map<string, number>();
  return {
    acquire(key) {
      const count = open.get(key) ?? 0;
      if (count >= max) return null;
      open.set(key, count + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const left = (open.get(key) ?? 1) - 1;
        if (left <= 0) open.delete(key);
        else open.set(key, left);
      };
    },
  };
}
