// SPDX-License-Identifier: AGPL-3.0-only
import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { NodePackagesSection } from "../components/node-designs/section";
import { SystemHeader } from "../components/system-header";
import { m } from "../lib/i18n";
import { getHomeFn, getIsInstanceAdmin } from "../server/fns";

type Search = { install?: string; design?: number };

export const Route = createFileRoute("/system_/nodes")({
  head: () => ({ meta: [{ title: m.title_page({ page: m.nodes_title() }) }] }),
  // `install` is a package name. An admin gets the install dialog for it, never an auto install.
  validateSearch: (raw: Record<string, unknown>): Search => ({
    install:
      typeof raw.install === "string" && /^(@[a-z0-9._~-]+\/)?[a-z0-9._~-]+$/.test(raw.install)
        ? raw.install.slice(0, 214)
        : undefined,
    // Temporary: picks one of the designs of this page.
    design: [1, 2, 3, 4, 5].find((value) => value === Number(raw.design)),
  }),
  beforeLoad: async ({ search }) => {
    const home = await getHomeFn();
    if (!home.signedIn) throw redirect({ to: "/sign-in" });
    const isAdmin = await getIsInstanceAdmin();
    // A person who is not an admin sees who to ask, but only when the link names a package.
    if (!isAdmin && !search.install) throw notFound();
    return { homeSlug: home.slug, isAdmin };
  },
  component: SystemNodes,
});

function SystemNodes() {
  const { homeSlug, isAdmin } = Route.useRouteContext();
  const { install, design } = Route.useSearch();
  return (
    <main className="reveal mx-auto flex w-full max-w-5xl flex-col gap-8 p-6">
      <SystemHeader homeSlug={homeSlug} />
      {isAdmin ? (
        <NodePackagesSection install={install} design={design} />
      ) : (
        <p className="max-w-prose text-pretty text-muted-foreground">
          {m.nodes_link_ask_admin({ name: install ?? "" })}
        </p>
      )}
    </main>
  );
}
