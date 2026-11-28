// SPDX-License-Identifier: AGPL-3.0-only

import { createFileRoute, useRouter } from "@tanstack/react-router";
import { credentialTypeCatalog } from "@zerodot/nodes";
import { Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@zerodot/ui";
import { useState } from "react";
import { CredentialDialog, type SavedCredential } from "../components/credential-dialog";
import { MissingCredentialDialog, packageForType } from "../components/missing-credential-dialog";
import { NodeIcon } from "../components/node-icon";
import { addServerCatalog } from "../lib/flow";
import { formatTime } from "../lib/format";
import { m } from "../lib/i18n";
import { credentialPackagesFn, getExtraCatalogFn } from "../server/fns";
import { credentialUsageFn, deleteCredentialFn, listCredentialsFn } from "../server/settings-fns";

export const Route = createFileRoute("/p/$projectSlug/credentials")({
  head: () => ({ meta: [{ title: m.title_page({ page: m.credentials_title() }) }] }),
  loader: async ({ params }) => {
    const [credentials, extra] = await Promise.all([
      listCredentialsFn({ data: { projectSlug: params.projectSlug } }),
      getExtraCatalogFn(),
    ]);
    addServerCatalog(extra);
    // Types that no installed package gives. The page asks to install their packages.
    const missing = [...new Set(credentials.map((c) => c.type))].filter((type) => !entryOf(type));
    const needed =
      missing.length > 0
        ? await credentialPackagesFn({ data: { types: missing } }).catch(() => null)
        : null;
    return { credentials, extra, needed };
  },
  validateSearch: (search: Record<string, unknown>) => ({
    oauth2: search.oauth2 === "connected" || search.oauth2 === "error" ? search.oauth2 : undefined,
    message: typeof search.message === "string" ? search.message : undefined,
  }),
  component: Credentials,
});

const entryOf = (type: string) => credentialTypeCatalog.find((t) => t.type === type);

/** Only an OAuth2 credential has a status to show. */
function statusOf(c: { type: string; status: string; connected: boolean }): string {
  if (!entryOf(c.type)?.oauth2) return "";
  if (c.status === "needs_reconnect") return m.credentials_status_reconnect();
  return c.connected ? m.credentials_status_connected() : m.credentials_status_not_connected();
}

function Credentials() {
  const { credentials, extra, needed } = Route.useLoaderData();
  // The loader runs on the server for a full page load. The browser gets the extra nodes here.
  addServerCatalog(extra);
  const { projectSlug } = Route.useParams();
  const { project } = Route.useRouteContext();
  const router = useRouter();
  const canEdit = project.role.split(",").some((r) => r === "owner" || r === "admin");
  const [editing, setEditing] = useState<SavedCredential | "new" | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);
  const search = Route.useSearch();
  const [message, setMessage] = useState<string | null>(
    search.oauth2 === "error" ? (search.message ?? m.credentials_connection_failed()) : null,
  );

  async function remove(credential: SavedCredential) {
    setMessage(null);
    const users = await credentialUsageFn({ data: { projectSlug, id: credential.id } });
    if (users.length > 0) {
      setMessage(
        m.credentials_in_use({
          name: credential.name,
          workflows: users.map((w) => w.name).join(", "),
        }),
      );
      return;
    }
    if (!window.confirm(m.credentials_confirm_delete({ name: credential.name }))) return;
    try {
      await deleteCredentialFn({ data: { projectSlug, id: credential.id } });
      await router.invalidate();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : m.common_could_not_delete());
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4">
      <div className="flex items-center justify-between">
        <h1 className="font-semibold">{m.credentials_title()}</h1>
        {canEdit && <Button onClick={() => setEditing("new")}>{m.credentials_new()}</Button>}
      </div>
      <p className="text-muted-foreground">{m.credentials_intro()}</p>
      {search.oauth2 === "connected" && <p role="status">{m.credentials_connected()}</p>}
      {message && (
        <p role="alert" className="text-destructive">
          {message}
        </p>
      )}
      {credentials.length === 0 ? (
        <p className="text-muted-foreground">{m.credentials_empty()}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{m.common_name()}</TableHead>
              <TableHead>{m.common_type()}</TableHead>
              <TableHead>{m.common_status()}</TableHead>
              <TableHead>{m.common_updated()}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {credentials.map((c) => (
              <TableRow key={c.id}>
                <TableCell className="font-medium">{c.name}</TableCell>
                <TableCell className="text-muted-foreground">
                  <span className="flex items-center gap-2">
                    <NodeIcon
                      name={entryOf(c.type)?.icon ?? "Key01Icon"}
                      src={entryOf(c.type)?.iconUrl}
                    />
                    {entryOf(c.type)?.label ?? packageForType(needed, c.type)?.label ?? c.type}
                  </span>
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {entryOf(c.type) ? statusOf(c) : m.credentials_not_installed()}
                </TableCell>
                <TableCell className="text-muted-foreground">{formatTime(c.updatedAt)}</TableCell>
                <TableCell className="text-right">
                  {!entryOf(c.type) && (
                    <Button variant="ghost" onClick={() => setInstalling(c.type)}>
                      {m.common_install()}
                    </Button>
                  )}
                  {canEdit && (
                    <>
                      {entryOf(c.type) && (
                        <Button variant="ghost" onClick={() => setEditing(c)}>
                          {m.common_edit()}
                        </Button>
                      )}
                      <Button variant="ghost" onClick={() => remove(c)}>
                        {m.common_delete()}
                      </Button>
                    </>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {editing && (
        <CredentialDialog
          key={editing === "new" ? "new" : editing.id}
          projectSlug={projectSlug}
          open
          existing={editing === "new" ? undefined : editing}
          onOpenChange={(open) => !open && setEditing(null)}
          onSaved={() => void router.invalidate()}
          onDeleted={() => void router.invalidate()}
        />
      )}
      {installing && (
        <MissingCredentialDialog
          type={installing}
          needed={needed}
          onClose={() => setInstalling(null)}
          onInstalled={() => {
            setInstalling(null);
            void router.invalidate();
          }}
        />
      )}
    </main>
  );
}
