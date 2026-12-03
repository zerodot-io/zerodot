// SPDX-License-Identifier: AGPL-3.0-only

import { RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Button,
  cn,
  Empty,
  EmptyDescription,
  EmptyHeader,
  Input,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@zerodot/ui";
import { m } from "../../lib/i18n";
import { NodeIcon } from "../node-icon";
import {
  FILTERS,
  hasUpdate,
  type NodePackagesModel,
  type PackageView,
  STATUS,
  Warning,
} from "../node-packages";

export const nodeCount = (count: number): string => `${count} ${count === 1 ? "node" : "nodes"}`;

export const sourceName = (item: PackageView): string =>
  item.registry
    ? `${item.verified ? m.nodes_verified() : m.nodes_community()} · ${item.registry.name}`
    : "zerodot";

export const summaryOf = (item: PackageView): string => item.summary || item.description;

export function Glyph({ item, className }: { item: PackageView; className?: string }) {
  return (
    <span
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted",
        className,
      )}
    >
      <NodeIcon name={item.icon ?? "PackageIcon"} src={item.iconUrl ?? undefined} />
    </span>
  );
}

/** Dot, status, and version. Problems show as a warning icon. */
export function Status({ item }: { item: PackageView }) {
  const status = STATUS[item.status];
  return (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${status.dot}`} />
      <span className="truncate">{item.version ?? status.text()}</span>
      {item.version !== null && <span className="sr-only">{status.text()}</span>}
      {item.error && <Warning label={item.error} tone="error" />}
      {item.version === null && item.incompatible && <Warning label={item.incompatible} />}
    </span>
  );
}

export function Actions({
  item,
  model,
  onAct,
  solo = false,
}: {
  item: PackageView;
  model: NodePackagesModel;
  /** Runs before a dialog opens, for example to close a sheet. */
  onAct?: () => void;
  /** True when this is the only package in view, so Install can use the accent color. */
  solo?: boolean;
}) {
  if (!model.canChange(item)) return null;
  const busy = model.busy === item.name;
  const act = (ask: (next: PackageView) => void) => () => {
    onAct?.();
    ask(item);
  };
  if (item.version === null) {
    return (
      <Button
        variant={solo ? "default" : "outline"}
        disabled={busy || !item.compatible}
        onClick={act(model.askInstall)}
      >
        {busy ? m.nodes_installing() : m.nodes_install()}
      </Button>
    );
  }
  const env = item.source === "env";
  return (
    <div className="flex shrink-0 gap-2">
      <Button
        variant={hasUpdate(item) ? "default" : "outline"}
        disabled={busy || env}
        title={env ? "Change it in ZERODOT_NODE_PACKAGES" : undefined}
        onClick={act(model.askVersion)}
      >
        {hasUpdate(item) ? `${m.nodes_update()} ${item.latest}` : m.nodes_version()}
      </Button>
      <Button
        variant="ghost"
        disabled={busy || env}
        title={env ? "Remove it from ZERODOT_NODE_PACKAGES" : undefined}
        onClick={act(model.askRemove)}
      >
        {m.nodes_remove()}
      </Button>
    </div>
  );
}

export function Toolbar({ model }: { model: NodePackagesModel }) {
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
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 transition-[color,background-color,transform] duration-150 ease-out hover:text-foreground active:scale-[0.97] ${on ? "bg-muted font-medium text-foreground" : "text-muted-foreground"}`}
            >
              {option.label}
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
        <RefreshButton model={model} />
      </div>
    </div>
  );
}

export function RefreshButton({ model }: { model: NodePackagesModel }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      aria-label={m.nodes_refresh()}
      title={m.nodes_refresh()}
      disabled={model.refreshing}
      onClick={() => void model.refresh()}
    >
      <HugeiconsIcon icon={RefreshIcon} className={model.refreshing ? "animate-spin" : undefined} />
    </Button>
  );
}

export function EmptyList({ model }: { model: NodePackagesModel }) {
  if (model.groups.length > 0) return null;
  const text = model.query.trim();
  return (
    <Empty>
      <EmptyHeader>
        <EmptyDescription>
          {model.overview?.packages.length === 0
            ? m.nodes_no_packages()
            : text
              ? `No package matches "${text}".`
              : m.nodes_nothing_in_list()}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

export function GroupTitle({ title, count }: { title: string; count: number }) {
  return (
    <h2 className="flex items-baseline gap-2 font-medium">
      {title}
      <span className="font-normal tabular-nums text-muted-foreground">{count}</span>
    </h2>
  );
}

/** Everything about one package: source, text, and its nodes. */
export function PackageDetail({ item }: { item: PackageView }) {
  return (
    <div className="flex flex-col gap-4">
      {item.description && <p className="text-pretty">{item.description}</p>}
      <dl className="grid grid-cols-[6rem_1fr] gap-y-1">
        <dt className="text-muted-foreground">Package</dt>
        <dd className="break-all font-mono">{item.name}</dd>
        <dt className="text-muted-foreground">Source</dt>
        <dd title={item.registry?.url}>{sourceName(item)}</dd>
        {item.source === "env" && (
          <>
            <dt className="text-muted-foreground">Set by</dt>
            <dd className="break-all font-mono">ZERODOT_NODE_PACKAGES</dd>
          </>
        )}
      </dl>
      {item.nodes.length > 0 && (
        <ul className="divide-y border-y">
          {item.nodes.map((node) => (
            <li key={node.type} className="flex flex-col py-2">
              <span className="font-medium">{node.label}</span>
              {node.description && (
                <span className="text-pretty text-muted-foreground">{node.description}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function PackageSheet({
  name,
  model,
  onClose,
}: {
  name: string | null;
  model: NodePackagesModel;
  onClose: () => void;
}) {
  const item = model.overview?.packages.find((entry) => entry.name === name);
  if (!item) return null;
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-[28rem]">
        <SheetHeader>
          <div className="flex items-center gap-3">
            <Glyph item={item} />
            <div className="flex min-w-0 flex-col">
              <SheetTitle>{item.label}</SheetTitle>
              <Status item={item} />
            </div>
          </div>
          <Actions item={item} model={model} onAct={onClose} solo />
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <PackageDetail item={item} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
