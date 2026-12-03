// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from "react";
import { hasUpdate, type NodePackagesModel } from "../node-packages";
import {
  Actions,
  EmptyList,
  Glyph,
  GroupTitle,
  nodeCount,
  PackageSheet,
  Status,
  summaryOf,
  Toolbar,
} from "./shared";

/** Design 1: a catalog of cards. A click on a card opens a sheet. */
export function TilesDesign({ model }: { model: NodePackagesModel }) {
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-8">
      <Toolbar model={model} />
      {model.groups.map((group) => (
        <section key={group.key} aria-label={group.title} className="flex flex-col gap-3">
          <GroupTitle title={group.title} count={group.items.length} />
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {group.items.map((item) => (
              <li
                key={item.name}
                className="relative flex flex-col gap-3 rounded-xl border p-4 transition-[border-color,transform] duration-150 ease-out hover:border-foreground/25 has-[>button:active]:scale-[0.98]"
              >
                <button
                  type="button"
                  aria-label={item.label}
                  onClick={() => setSelected(item.name)}
                  className="absolute inset-0 rounded-xl focus-visible:outline-2 focus-visible:outline-ring"
                />
                <div className="flex items-start justify-between gap-2">
                  <Glyph item={item} />
                  {hasUpdate(item) && (
                    <span className="flex items-center gap-1.5">
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
                      {item.latest}
                    </span>
                  )}
                </div>
                <div className="flex flex-1 flex-col gap-1">
                  <span className="font-medium">{item.label}</span>
                  <p className="line-clamp-2 text-pretty text-muted-foreground">
                    {summaryOf(item)}
                  </p>
                </div>
                <div className="flex min-h-8 items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="relative">
                      <Status item={item} />
                    </span>
                    <span className="truncate tabular-nums text-muted-foreground">
                      {nodeCount(item.nodes.length)}
                    </span>
                  </div>
                  {item.version === null && (
                    <span className="relative">
                      <Actions item={item} model={model} />
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <EmptyList model={model} />
      {model.registries}
      <PackageSheet name={selected} model={model} onClose={() => setSelected(null)} />
    </div>
  );
}
