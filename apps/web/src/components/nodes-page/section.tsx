// SPDX-License-Identifier: AGPL-3.0-only

import { PackageAddIcon, RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  Input,
  Skeleton,
  Tooltip,
} from "@zerodot/ui";
import { m } from "../../lib/i18n";
import { PackageDialog } from "./package-dialog";
import { Glyph, nodeCount, Status } from "./parts";
import { RegistryList } from "./registry-list";
import {
  type Filter,
  hasUpdate,
  type NodesPageModel,
  type PackageView,
  useNodesPage,
} from "./use-nodes-page";

const FILTERS: { value: Filter; label: () => string }[] = [
  { value: "all", label: m.nodes_all },
  { value: "installed", label: m.nodes_installed },
  { value: "available", label: m.nodes_not_installed },
];

function Toolbar({ model }: { model: NodesPageModel }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="tablist" aria-label={m.nodes_filter()} className="-mx-2.5 flex gap-1">
        {FILTERS.map((option) => {
          const on = option.value === model.filter;
          return (
            <button
              key={option.value}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => model.setFilter(option.value)}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 transition-[color,background-color,scale] duration-150 ease-out hover:text-foreground active:scale-[0.97] ${on ? "bg-muted font-medium text-foreground" : "text-muted-foreground"}`}
            >
              {option.label()}
              <span className="tabular-nums text-muted-foreground">
                {model.counts[option.value]}
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex w-full items-center gap-2 sm:w-auto">
        <Input
          type="search"
          value={model.query}
          onChange={(event) => model.setQuery(event.target.value)}
          placeholder={m.nodes_search_placeholder()}
          aria-label={m.nodes_search()}
          className="w-full sm:w-72"
        />
        <Tooltip label={m.nodes_refresh()}>
          <Button
            type="button"
            variant="outline"
            size="icon"
            disabled={model.refreshing}
            onClick={() => void model.refresh()}
          >
            <HugeiconsIcon
              icon={RefreshIcon}
              className={model.refreshing ? "animate-spin" : undefined}
            />
          </Button>
        </Tooltip>
      </div>
    </div>
  );
}

/** One package. A click opens its dialog. Install opens the dialog at the install step. */
function Card({ model, item }: { model: NodesPageModel; item: PackageView }) {
  const open = (step: "detail" | "install") => model.openCard(item.name, step);
  return (
    <li
      data-package={item.name}
      className="relative flex flex-col gap-4 bg-background rounded-xl border p-4 transition-[border-color,scale] duration-150 ease-out hover:border-foreground/25 has-[>button:active]:scale-[0.98]"
    >
      <button
        type="button"
        aria-label={item.label}
        onClick={() => open("detail")}
        className="absolute inset-0 rounded-xl focus-visible:outline-2 focus-visible:outline-ring"
      />
      <div className="flex items-center gap-3">
        <Glyph item={item} />
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-semibold">{item.label}</span>
          <span className="truncate font-mono text-muted-foreground" title={item.name}>
            {item.name}
          </span>
        </div>
      </div>
      <p className="line-clamp-2 flex-1 text-pretty">{item.summary || item.description}</p>
      <div className="flex min-h-8 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3 text-muted-foreground">
          {(item.version !== null || item.error || item.incompatible) && (
            <span className="relative">
              <Status item={item} />
            </span>
          )}
          <span className="truncate tabular-nums">{nodeCount(item.nodes.length)}</span>
          {hasUpdate(item) && (
            <span className="flex items-center gap-1.5 truncate text-foreground tabular-nums">
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />
              {m.nodes_update()} {item.latest}
            </span>
          )}
        </div>
        {item.version === null && model.canChange(item) && (
          <Button
            variant="outline"
            className="relative"
            disabled={!item.compatible || (item.registry !== null && !item.latest)}
            onClick={() => open("install")}
          >
            <HugeiconsIcon icon={PackageAddIcon} />
            {m.nodes_install()}
          </Button>
        )}
      </div>
    </li>
  );
}

/** The Nodes page of the System section: what is installed, and what one can install. */
export function NodePackagesSection({ install }: { install?: string }) {
  const model = useNodesPage(install);
  const { overview, groups, query } = model;

  if (!overview) {
    return (
      <div
        role="status"
        aria-label={m.nodes_loading()}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
      >
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-44 w-full rounded-xl" />
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-4">
        <p className="max-w-prose text-pretty text-muted-foreground">
          {m.nodes_intro()}
          {!overview.installEnabled && ` ${m.nodes_install_off()}`}
        </p>
        {model.linkNotice && (
          <p className="max-w-prose text-pretty font-medium">{model.linkNotice}</p>
        )}
        <Toolbar model={model} />
      </div>
      {groups.map((group) => (
        <section key={group.key} aria-label={group.title} className="flex flex-col gap-3">
          <h2 className="flex items-baseline gap-2 font-semibold text-lg">
            {group.title}
            <span className="font-normal tabular-nums text-muted-foreground">
              {group.items.length}
            </span>
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {group.items.map((item) => (
              <Card key={item.name} model={model} item={item} />
            ))}
          </ul>
        </section>
      ))}
      {groups.length === 0 && (
        <Empty>
          <EmptyHeader>
            <EmptyDescription>
              {overview.packages.length === 0
                ? m.nodes_no_packages()
                : query.trim()
                  ? m.nodes_no_match({ query: query.trim() })
                  : m.nodes_nothing_in_list()}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {overview.catalogError && (
        <p className="text-muted-foreground">
          {m.nodes_catalog_error({ error: overview.catalogError })}
        </p>
      )}
      <RegistryList model={model} />
      <PackageDialog model={model} />
    </div>
  );
}
