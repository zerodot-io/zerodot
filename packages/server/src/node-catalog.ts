// SPDX-License-Identifier: AGPL-3.0-only
import { SDK_VERSION, satisfiesSdk } from "@zerodot/node-sdk";
import {
  type CatalogPackage,
  DEFAULT_CATALOG_URL,
  fetchCatalog,
  isVerified,
  type VerifiedPackage,
} from "@zerodot/nodes/install";

export const catalogUrl = (): string => process.env.ZERODOT_NODE_CATALOG_URL || DEFAULT_CATALOG_URL;

export type PackageForTypes = {
  name: string;
  label: string;
  version: string;
  /** False when the newest version needs a newer zerodot. */
  compatible: boolean;
  /** The node types of the question that this package gives. */
  types: string[];
};

/** The catalog packages that give the node types, and the types that no package gives. */
export async function catalogPackagesForTypes(types: string[]): Promise<{
  catalogError: string | null;
  packages: PackageForTypes[];
  unknown: string[];
}> {
  if (types.length === 0) return { catalogError: null, packages: [], unknown: [] };
  try {
    const packages: PackageForTypes[] = [];
    const found = new Set<string>();
    for (const item of await fetchCatalog(catalogUrl())) {
      const given = item.nodes.map((node) => node.type).filter((type) => types.includes(type));
      if (given.length === 0) continue;
      for (const type of given) found.add(type);
      packages.push({
        name: item.name,
        label: item.label,
        version: item.version,
        compatible: satisfiesSdk(item.sdk, SDK_VERSION),
        types: given,
      });
    }
    return { catalogError: null, packages, unknown: types.filter((type) => !found.has(type)) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The catalog is not reachable";
    return { catalogError: message, packages: [], unknown: types };
  }
}

// ---- Search across the catalog and the community registries. Read only. ----

/** One list of packages: the main catalog, or a community registry. */
export type CatalogSource = {
  name: string;
  url: string;
  /** True for the main catalog. A community registry lists packages that others wrote. */
  official: boolean;
  packages: CatalogPackage[];
};

/** A list that could not be read. */
export type SourceFailure = { name: string; url: string; error: string };

export type Trust = "official" | "verified" | "community";

export type FoundPackage = {
  name: string;
  label: string;
  summary: string;
  version: string;
  compatible: boolean;
  installed: boolean;
  registry: { name: string; url: string; trust: Trust };
  nodes: { type: string; label: string }[];
  /** Null when the package is installed. */
  installUrl: string | null;
};

type Candidate = { source: CatalogSource; item: CatalogPackage };

export type LookupState = {
  /** Names of the packages that are installed or loaded now. */
  installed: Set<string>;
  verified: VerifiedPackage[];
  baseUrl: string;
};

/** The link that opens the install flow for a package. An instance admin must still click Install. */
export const installUrlFor = (baseUrl: string, name: string): string =>
  `${baseUrl.replace(/\/+$/, "")}/system/nodes?install=${encodeURIComponent(name)}`;

/** Each package once. The first list wins, so give the main catalog first. */
export function mergeSources(sources: CatalogSource[]): Candidate[] {
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const source of sources) {
    for (const item of source.packages) {
      if (seen.has(item.name)) continue;
      seen.add(item.name);
      out.push({ source, item });
    }
  }
  return out;
}

function matchesQuery(item: CatalogPackage, query: string): boolean {
  const text = [
    item.name,
    item.label,
    item.summary,
    item.description,
    ...item.nodes.flatMap((node) => [node.type, node.label, node.description ?? ""]),
  ]
    .join(" ")
    .toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
}

function toFound({ source, item }: Candidate, state: LookupState): FoundPackage {
  const installed = state.installed.has(item.name);
  const trust: Trust = source.official
    ? "official"
    : isVerified(state.verified, item.name, item.version, item.integrity)
      ? "verified"
      : "community";
  return {
    name: item.name,
    label: item.label,
    summary: item.summary,
    version: item.version,
    compatible: satisfiesSdk(item.sdk, SDK_VERSION),
    installed,
    registry: { name: source.name, url: source.url, trust },
    nodes: item.nodes.map((node) => ({ type: node.type, label: node.label })),
    installUrl: installed ? null : installUrlFor(state.baseUrl, item.name),
  };
}

/** The packages that match the words of `query` (all words must match). An empty query matches all. */
export function searchPackages(
  sources: CatalogSource[],
  query: string,
  state: LookupState,
  limit = 20,
): { packages: FoundPackage[]; total: number } {
  const hits = mergeSources(sources).filter(({ item }) => matchesQuery(item, query));
  return { packages: hits.slice(0, limit).map((hit) => toFound(hit, state)), total: hits.length };
}

export type MissingTypeHelp = {
  type: string;
  package: FoundPackage;
  message: string;
};

/** For each node type, the package that gives it and a sentence for the agent. */
export function helpForTypes(
  sources: CatalogSource[],
  types: string[],
  state: LookupState,
): { help: MissingTypeHelp[]; unknown: string[] } {
  const candidates = mergeSources(sources);
  const help: MissingTypeHelp[] = [];
  const unknown: string[] = [];
  for (const type of types) {
    const hit = candidates.find(({ item }) => item.nodes.some((node) => node.type === type));
    if (!hit) {
      unknown.push(type);
      continue;
    }
    const found = toFound(hit, state);
    const where = `${found.name} ${found.version} (${found.registry.name}, ${found.registry.trust})`;
    const message = found.installed
      ? `Node type "${type}" is in the package ${where}, which is installed but did not load. Ask an instance admin to check the Nodes page.`
      : `Node type "${type}" is in the package ${where}, which is not installed. An instance admin can install it: ${found.installUrl}${
          found.compatible ? "" : " (the newest version needs a newer zerodot)"
        }`;
    help.push({ type, package: found, message });
  }
  return { help, unknown };
}
