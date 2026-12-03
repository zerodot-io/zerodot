// SPDX-License-Identifier: AGPL-3.0-only

import { toast } from "@zerodot/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { m } from "../../lib/i18n";
import { getNodePackagesFn, refreshNodePackagesFn } from "../../server/fns";
import { errorText, isNewer, refreshServerCatalog } from "../node-packages";
import { morph } from "./morph";

export type Overview = Awaited<ReturnType<typeof getNodePackagesFn>>;
export type PackageView = Overview["packages"][number];
export type RegistryView = Overview["registries"][number];

/** What the dialog shows. The page has no other surface for details or questions. */
export type Panel =
  | { kind: "package"; name: string; step: "detail" | "install" | "version" | "remove" }
  | { kind: "add-registry" }
  | { kind: "remove-registry"; registry: RegistryView };

export type Filter = "all" | "installed" | "available";

/** True when a newer version that works with this zerodot is in the catalog. */
export const hasUpdate = (item: PackageView): boolean =>
  item.compatible && isNewer(item.latest, item.version);

const matches = (item: PackageView, query: string): boolean =>
  `${item.label} ${item.name} ${item.description} ${item.nodes
    .map((node) => `${node.label} ${node.description ?? ""} ${node.type}`)
    .join(" ")}`
    .toLowerCase()
    .includes(query);

/** State and actions of the Nodes page. */
export function useNodesPage(install?: string) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  /** True while the open dialog came from a card, so it moves as that card and not by itself. */
  const [morphed, setMorphed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [refreshing, setRefreshing] = useState(false);
  const opened = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      setOverview(await getNodePackagesFn());
    } catch (error) {
      toast.error(errorText(error));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** False when this admin cannot add or change the package here. */
  const canChange = useCallback(
    (item: PackageView): boolean =>
      overview?.installEnabled === true &&
      (!item.registry ||
        item.version !== null ||
        (overview.communityEnabled && (item.verified || overview.unverifiedEnabled))),
    [overview],
  );

  // A link with `?install=name` opens the install step once. The admin must still click Install.
  useEffect(() => {
    if (!overview || !install || opened.current === install) return;
    opened.current = install;
    const item = overview.packages.find((entry) => entry.name === install);
    if (!item || item.version !== null || !canChange(item)) return;
    setPanel({ kind: "package", name: item.name, step: "install" });
  }, [overview, install, canChange]);

  /** Reads the catalog again. The server keeps it for ten minutes, so a new version waits. */
  async function refresh() {
    setRefreshing(true);
    try {
      setOverview(await refreshNodePackagesFn());
      toast.success(m.nodes_packages_refreshed());
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setRefreshing(false);
    }
  }

  /** Runs one change. On success the dialog goes to `next`. On an error it stays where it is. */
  async function run(work: () => Promise<unknown>, done: string, next: Panel | null) {
    setBusy(true);
    try {
      await work();
      await refreshServerCatalog();
      toast.success(done);
      await load();
      setPanel(next);
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  /** Opens a package from its card. The dialog grows from the card when the browser can do it. */
  function openCard(name: string, step: "detail" | "install") {
    const next: Panel = { kind: "package", name, step };
    const moved = morph(name, "dialog", () => {
      setMorphed(true);
      setPanel(next);
    });
    if (!moved) {
      setMorphed(false);
      setPanel(next);
    }
  }

  /** Closes the dialog. A package goes back into its card. */
  function close() {
    const moved =
      panel?.kind === "package" &&
      morph(panel.name, "card", () => {
        setMorphed(true);
        setPanel(null);
      });
    if (!moved) {
      setMorphed(false);
      setPanel(null);
    }
  }

  const linked = install ? overview?.packages.find((entry) => entry.name === install) : undefined;
  const linkNotice =
    !install || !overview
      ? null
      : !overview.installEnabled
        ? m.nodes_link_off({ name: install })
        : !linked
          ? m.nodes_link_missing({ name: install })
          : linked.version !== null
            ? m.nodes_link_installed({ name: install })
            : !canChange(linked)
              ? m.nodes_link_community_off({ name: install })
              : m.nodes_link_ready({ name: install });

  const text = query.trim().toLowerCase();
  const found = (overview?.packages ?? []).filter((item) => !text || matches(item, text));
  const installed = found.filter((item) => item.version !== null);
  const available = found.filter((item) => item.version === null && !item.registry);
  const community = found.filter((item) => item.version === null && item.registry);
  const counts: Record<Filter, number> = {
    all: found.length,
    installed: installed.length,
    available: available.length + community.length,
  };
  const groups = [
    {
      key: "installed",
      title: m.nodes_installed(),
      items: filter === "available" ? [] : installed,
    },
    {
      key: "available",
      title: m.nodes_available(),
      items: filter === "installed" ? [] : available,
    },
    {
      key: "community",
      title: m.nodes_community(),
      items: filter === "installed" ? [] : community,
    },
  ].filter((group) => group.items.length > 0);

  return {
    overview,
    groups,
    counts,
    query,
    setQuery,
    filter,
    setFilter,
    linkNotice,
    refresh,
    refreshing,
    panel,
    setPanel,
    morphed,
    openCard,
    close,
    busy,
    run,
    canChange,
  };
}

export type NodesPageModel = ReturnType<typeof useNodesPage>;
