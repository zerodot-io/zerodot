// SPDX-License-Identifier: AGPL-3.0-only

import { useStore } from "@xyflow/react";
import { useEffect } from "react";

const SAFETY_MS = 500;

// Pair with className="fit-reveal" on <ReactFlow fitView>. The viewport stays hidden until the first
// fit is applied, so the canvas never paints at the default zoom first. React Flow clears fitViewQueued
// in the same tick that it sets the fitted viewport. An empty flow never fits, so it shows at once.
export function FlowReveal() {
  const domNode = useStore((state) => state.domNode);
  const ready = useStore((state) => !state.fitViewQueued || state.nodeLookup.size === 0);

  useEffect(() => {
    if (!domNode) return;
    if (ready) {
      domNode.setAttribute("data-fit-ready", "");
      return;
    }
    const timer = window.setTimeout(() => domNode.setAttribute("data-fit-ready", ""), SAFETY_MS);
    return () => window.clearTimeout(timer);
  }, [domNode, ready]);

  return null;
}
