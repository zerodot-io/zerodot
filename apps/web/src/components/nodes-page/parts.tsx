// SPDX-License-Identifier: AGPL-3.0-only

import { m } from "../../lib/i18n";
import { NodeIcon } from "../node-icon";
import { Warning } from "../node-packages";
import type { PackageView } from "./use-nodes-page";

const STATUS: Record<PackageView["status"], { text: () => string; dot: string }> = {
  loaded: { text: m.nodes_installed, dot: "bg-emerald-500" },
  error: { text: m.nodes_failed_to_load, dot: "bg-destructive" },
  "not-loaded": { text: m.nodes_not_loaded_yet, dot: "bg-amber-500" },
  available: { text: m.nodes_not_installed, dot: "bg-muted-foreground/40" },
};

export const nodeCount = (count: number): string =>
  count === 1 ? m.nodes_count_one() : m.nodes_count({ count });

/** The logo of a package. It has no box behind it, so the brand colors stand alone. */
export function Glyph({ item, large = false }: { item: PackageView; large?: boolean }) {
  return (
    <NodeIcon
      variant="inline"
      name={item.icon ?? "PackageIcon"}
      src={item.iconUrl ?? undefined}
      className={large ? "size-12" : "size-8"}
    />
  );
}

/** Dot, status, and version. Problems show as a warning icon. */
export function Status({ item }: { item: PackageView }) {
  const status = STATUS[item.status];
  return (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${status.dot}`} />
      <span className="truncate tabular-nums">{item.version ?? status.text()}</span>
      {item.version !== null && <span className="sr-only">{status.text()}</span>}
      {item.error && <Warning label={item.error} tone="error" />}
      {item.version === null && item.incompatible && <Warning label={item.incompatible} />}
    </span>
  );
}
