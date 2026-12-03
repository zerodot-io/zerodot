// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from "react";
import { m } from "../../lib/i18n";
import { hasUpdate, type NodePackagesModel, type PackageView, STATUS } from "../node-packages";
import { Actions, Glyph, GroupTitle, PackageSheet, RefreshButton, summaryOf } from "./shared";

/** Design 5: installed packages sit on a shelf, updates ask for attention, then you add more. */
export function ShelfDesign({ model }: { model: NodePackagesModel }) {
  const [selected, setSelected] = useState<string | null>(null);
  const { overview } = model;
  const installed = overview?.packages.filter((item) => item.version !== null) ?? [];
  const updates = installed.filter(hasUpdate);
  // The shelf replaces the filter tabs, so this design lists what is not installed.
  const text = model.query.trim().toLowerCase();
  const rest =
    overview?.packages.filter(
      (item) =>
        item.version === null &&
        `${item.label} ${item.name} ${item.description} ${item.nodes.map((n) => n.label).join(" ")}`
          .toLowerCase()
          .includes(text),
    ) ?? [];
  const groups = [
    { title: m.nodes_available(), items: rest.filter((item) => !item.registry) },
    { title: m.nodes_community(), items: rest.filter((item) => item.registry) },
  ].filter((group) => group.items.length > 0);

  const names = (item: PackageView) => item.nodes.map((node) => node.label).join(", ");

  return (
    <div className="flex flex-col gap-10">
      <section
        aria-label={m.nodes_installed()}
        className="flex flex-col gap-3 rounded-2xl bg-muted/50 p-4"
      >
        <div className="flex items-center justify-between gap-3">
          <GroupTitle title={m.nodes_installed()} count={installed.length} />
          <RefreshButton model={model} />
        </div>
        {installed.length === 0 ? (
          <p className="text-muted-foreground">{m.nodes_nothing_in_list()}</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {installed.map((item) => (
              <li key={item.name}>
                <button
                  type="button"
                  onClick={() => setSelected(item.name)}
                  className="flex items-center gap-2 rounded-xl bg-background py-1.5 pr-3 pl-1.5 shadow-default transition-[box-shadow,transform] duration-150 ease-out hover:shadow-raised active:scale-[0.97]"
                >
                  <Glyph item={item} className="size-8" />
                  <span className="font-medium">{item.label}</span>
                  <span className="tabular-nums text-muted-foreground">{item.version}</span>
                  {(item.status !== "loaded" || hasUpdate(item)) && (
                    <span
                      aria-hidden="true"
                      className={`size-1.5 rounded-full ${item.status === "loaded" ? "bg-primary" : STATUS[item.status].dot}`}
                    />
                  )}
                  <span className="sr-only">{STATUS[item.status].text()}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {updates.length > 0 && (
          <ul className="divide-y rounded-xl bg-background shadow-default">
            {updates.map((item) => (
              <li key={item.name} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="min-w-0 truncate">
                  <span className="font-medium">{item.label}</span>{" "}
                  <span className="tabular-nums text-muted-foreground">
                    {item.version} → {item.latest}
                  </span>
                </span>
                <Actions item={item} model={model} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex flex-col gap-6">
        <input
          type="search"
          value={model.query}
          onChange={(event) => model.setQuery(event.target.value)}
          placeholder={m.nodes_search_placeholder()}
          aria-label={m.nodes_search()}
          className="w-full border-b bg-transparent py-3 outline-none transition-colors duration-150 ease-out placeholder:text-muted-foreground focus:border-foreground"
        />
        {groups.map((group) => (
          <section key={group.title} aria-label={group.title} className="flex flex-col gap-2">
            <GroupTitle title={group.title} count={group.items.length} />
            <ul className="grid gap-x-8 md:grid-cols-2">
              {group.items.map((item) => (
                <li key={item.name} className="flex items-center gap-3 border-b py-3">
                  <button
                    type="button"
                    onClick={() => setSelected(item.name)}
                    className="group flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <Glyph item={item} />
                    <span className="flex min-w-0 flex-col">
                      <span className="font-medium underline-offset-4 group-hover:underline">
                        {item.label}
                      </span>
                      <span className="truncate text-muted-foreground">
                        {names(item) || summaryOf(item)}
                      </span>
                    </span>
                  </button>
                  <Actions item={item} model={model} />
                </li>
              ))}
            </ul>
          </section>
        ))}
        {groups.length === 0 &&
          (text ? (
            <p className="text-muted-foreground">No package matches "{model.query.trim()}".</p>
          ) : (
            <p className="text-muted-foreground">{m.nodes_nothing_in_list()}</p>
          ))}
      </div>
      {model.registries}
      <PackageSheet name={selected} model={model} onClose={() => setSelected(null)} />
    </div>
  );
}
