// SPDX-License-Identifier: AGPL-3.0-only
import { type Db, getNodePackages, getNodeRegistries } from "@zerodot/db";
import { fetchCatalog, fetchRegistry, packageReports } from "@zerodot/nodes/install";
import {
  type CatalogSource,
  catalogUrl,
  type FoundPackage,
  helpForTypes,
  type LookupState,
  type MissingTypeHelp,
  type SourceFailure,
  searchPackages,
} from "./node-catalog";
import {
  communityEnabled,
  envPackages,
  installEnabled,
  verifiedList,
} from "./node-packages.server";

/**
 * Reads the main catalog and every community registry of the instance. A list that fails is
 * reported in `failed`: the others still answer. Read only: nothing is installed.
 */
async function readSources(db: Db, baseUrl: string) {
  const saved = await getNodeRegistries(db);
  const main = { name: "zerodot catalog", url: catalogUrl() };
  const [verified, installedRows, results] = await Promise.all([
    saved.length > 0 ? verifiedList() : [],
    getNodePackages(db),
    Promise.allSettled([
      fetchCatalog(main.url),
      ...saved.map((registry) => fetchRegistry(registry.url)),
    ]),
  ]);
  const sources: CatalogSource[] = [];
  const failed: SourceFailure[] = [];
  const lists = [
    { ...main, official: true },
    ...saved.map((registry) => ({ name: registry.name, url: registry.url, official: false })),
  ];
  lists.forEach((list, index) => {
    const result = results[index];
    if (result?.status === "fulfilled") {
      const packages = Array.isArray(result.value) ? result.value : result.value.packages;
      sources.push({ ...list, packages });
    } else {
      const reason: unknown = result?.reason;
      failed.push({
        name: list.name,
        url: list.url,
        error: reason instanceof Error ? reason.message : "The list is not reachable",
      });
    }
  });
  const state: LookupState = {
    installed: new Set([
      ...installedRows.map((item) => item.name),
      ...envPackages(),
      ...packageReports().map((report) => report.name),
    ]),
    verified,
    baseUrl,
  };
  return { sources, failed, state };
}

export type CatalogSearch = {
  packages: FoundPackage[];
  /** How many packages matched. `packages` has at most 20. */
  total: number;
  /** The lists that could not be read. The packages of the other lists are in `packages`. */
  failed: SourceFailure[];
  installEnabled: boolean;
  communityEnabled: boolean;
};

export async function searchNodeCatalog(
  db: Db,
  baseUrl: string,
  query: string,
): Promise<CatalogSearch> {
  const { sources, failed, state } = await readSources(db, baseUrl);
  const found = searchPackages(sources, query, state);
  return {
    ...found,
    failed,
    installEnabled: installEnabled(),
    communityEnabled: communityEnabled(),
  };
}

/** For node types that are not installed: the packages that give them, from every list. */
export async function missingTypeHelp(
  db: Db,
  baseUrl: string,
  types: string[],
): Promise<{ help: MissingTypeHelp[]; failed: SourceFailure[] }> {
  const { sources, failed, state } = await readSources(db, baseUrl);
  return { help: helpForTypes(sources, types, state).help, failed };
}

/**
 * The type and the label of every node of the packages that are not installed, in the main
 * catalog and, when community packages are on, in the community registries. A pasted workflow from another tool is matched against them.
 * A list that fails is left out.
 */
export async function catalogNodes(db: Db): Promise<{ type: string; label: string }[]> {
  const { sources, state } = await readSources(db, "");
  const community = communityEnabled();
  return (
    sources
      .filter((source) => source.official || community)
      .flatMap((source) => source.packages)
      // An installed package gives its nodes from the installed list. A node that its list names
      // and that did not load cannot be installed, so it must not match.
      .filter((item) => !state.installed.has(item.name))
      .flatMap((item) => item.nodes)
      .map((node) => ({ type: node.type, label: node.label }))
  );
}
