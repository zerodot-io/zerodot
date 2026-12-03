// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from "react";
import { NodeIcon } from "../node-icon";
import type { NodePackagesModel, PackageView } from "../node-packages";
import {
  Actions,
  EmptyList,
  Glyph,
  nodeCount,
  Status,
  sourceName,
  summaryOf,
  Toolbar,
} from "./shared";

const LIMIT = 6;

/** The nodes of one package. A search shows only the nodes that match, when some do. */
function Nodes({ item, query }: { item: PackageView; query: string }) {
  const [all, setAll] = useState(false);
  const text = query.trim().toLowerCase();
  const hits = text
    ? item.nodes.filter((node) =>
        `${node.label} ${node.description ?? ""} ${node.type}`.toLowerCase().includes(text),
      )
    : [];
  const list = hits.length > 0 ? hits : item.nodes;
  const shown = all ? list : list.slice(0, LIMIT);
  if (list.length === 0) return <p className="text-pretty">{item.description}</p>;
  return (
    <div className="flex flex-col items-start gap-3">
      <ul className="grid w-full gap-2 sm:grid-cols-2">
        {shown.map((node) => (
          <li key={node.type} className="flex gap-3 rounded-lg border bg-background p-3">
            <NodeIcon name={item.icon ?? "PackageIcon"} src={item.iconUrl ?? undefined} />
            <span className="flex min-w-0 flex-col">
              <span className="font-medium">{node.label}</span>
              {node.description && (
                <span className="line-clamp-2 text-pretty text-muted-foreground">
                  {node.description}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
      {list.length > LIMIT && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll((value) => !value)}
          className="rounded-md text-muted-foreground transition-colors duration-150 ease-out hover:text-foreground"
        >
          {all ? "Show fewer" : `Show all ${nodeCount(list.length)}`}
        </button>
      )}
    </div>
  );
}

/** Design 4: the nodes come first. Each package is a chapter that shows what you get. */
export function NodeIndexDesign({ model }: { model: NodePackagesModel }) {
  return (
    <div className="flex flex-col gap-6">
      <Toolbar model={model} />
      {model.groups.map((group) => (
        <section key={group.key} aria-label={group.title} className="flex flex-col">
          <h2 className="border-b pb-2 text-muted-foreground">
            {group.title} <span className="tabular-nums">{group.items.length}</span>
          </h2>
          {group.items.map((item) => (
            <article
              key={item.name}
              className="grid items-start gap-4 border-b py-6 md:grid-cols-[16rem_1fr] md:gap-8"
            >
              <div className="flex flex-col items-start gap-3 md:sticky md:top-6">
                <Glyph item={item} />
                <div className="flex flex-col gap-1">
                  <h3 className="font-medium">{item.label}</h3>
                  <p className="text-pretty text-muted-foreground">{summaryOf(item)}</p>
                </div>
                <div className="flex flex-col">
                  <Status item={item} />
                  {item.registry && (
                    <span className="text-muted-foreground" title={item.registry.url}>
                      {sourceName(item)}
                    </span>
                  )}
                </div>
                <Actions item={item} model={model} />
              </div>
              <Nodes item={item} query={model.query} />
            </article>
          ))}
        </section>
      ))}
      <EmptyList model={model} />
      {model.registries}
    </div>
  );
}
