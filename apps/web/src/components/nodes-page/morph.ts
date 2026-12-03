// SPDX-License-Identifier: AGPL-3.0-only

import { flushSync } from "react-dom";

/** The shared name of a card and the dialog that grows from it. See app.css. */
export const MORPH_NAME = "node-card";

/** True when the browser can morph a card into a dialog, and the person accepts motion. */
export const canMorph = (): boolean =>
  typeof document.startViewTransition === "function" &&
  window.matchMedia("(min-width: 768px) and (prefers-reduced-motion: no-preference)").matches;

const card = (name: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-package="${CSS.escape(name)}"]`);

/**
 * Runs `update` as a view transition between the card of a package and its dialog.
 * `to` tells which of the two is on screen after the update.
 * It returns false when there is no morph. Then the caller updates in the usual way.
 */
export function morph(name: string, to: "dialog" | "card", update: () => void): boolean {
  const from = card(name);
  if (!from || !canMorph()) return false;
  const root = document.documentElement;
  root.dataset.morph = to;
  // Only one element can have the name at a time. The dialog sets its own.
  if (to === "dialog") from.style.viewTransitionName = MORPH_NAME;
  let target: HTMLElement | null = null;
  const transition = document.startViewTransition(() => {
    from.style.viewTransitionName = "";
    flushSync(update);
    if (to === "card") {
      // The card can be a new element: after an install it moves to another group.
      target = card(name);
      if (target) target.style.viewTransitionName = MORPH_NAME;
    }
  });
  // A new transition can skip this one. The update still happens, so that is not an error.
  transition.ready.catch(() => {});
  void transition.finished.finally(() => {
    if (target) target.style.viewTransitionName = "";
    delete root.dataset.morph;
  });
  return true;
}
