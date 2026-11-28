// SPDX-License-Identifier: AGPL-3.0-only

import { createFileRoute, useRouter } from "@tanstack/react-router";
import {
  Badge,
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@zerodot/ui";
import { useState } from "react";
import { ApiKeyDialog } from "../components/api-key-dialog";
import { BuildWithAiDialog } from "../components/build-with-ai-dialog";
import { formatTime } from "../lib/format";
import { m } from "../lib/i18n";
import { deleteApiKeyFn, listApiKeysFn } from "../server/api-key-fns";

export const Route = createFileRoute("/p/$projectSlug/api-keys")({
  head: () => ({ meta: [{ title: m.title_page({ page: m.apikeys_title() }) }] }),
  loader: async ({ params, context }) => {
    const isAdmin = context.project.role.split(",").some((r) => r === "owner" || r === "admin");
    return isAdmin ? listApiKeysFn({ data: { projectSlug: params.projectSlug } }) : null;
  },
  component: ApiKeys,
});

function ApiKeys() {
  const keys = Route.useLoaderData();
  const { projectSlug } = Route.useParams();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [buildingWithAi, setBuildingWithAi] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (keys === null) {
    return (
      <main className="mx-auto w-full max-w-4xl p-4">
        <h1 className="font-semibold">{m.apikeys_title()}</h1>
        <p className="text-muted-foreground">{m.apikeys_admin_only()}</p>
      </main>
    );
  }

  async function remove(id: string, name: string) {
    setMessage(null);
    if (!window.confirm(m.apikeys_confirm_delete({ name }))) return;
    try {
      await deleteApiKeyFn({ data: { projectSlug, id } });
      await router.invalidate();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : m.common_could_not_delete());
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4">
      <div className="flex items-center justify-between">
        <h1 className="font-semibold">{m.apikeys_title()}</h1>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setBuildingWithAi(true)}>
            {m.buildai_button()}
          </Button>
          <Button onClick={() => setCreating(true)}>{m.apikeys_new()}</Button>
        </div>
      </div>
      <p className="text-muted-foreground">
        {m.apikeys_intro()}{" "}
        <a className="underline underline-offset-2" href="/api/v1/openapi.json">
          {m.apikeys_openapi()}
        </a>
      </p>
      {message && (
        <p role="alert" className="text-destructive">
          {message}
        </p>
      )}
      {keys.length === 0 ? (
        <p className="text-muted-foreground">{m.apikeys_empty()}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{m.common_name()}</TableHead>
              <TableHead>{m.apikeys_key()}</TableHead>
              <TableHead>{m.apikeys_role()}</TableHead>
              <TableHead>{m.apikeys_expires()}</TableHead>
              <TableHead>{m.apikeys_last_used()}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {keys.map((k) => (
              <TableRow key={k.id}>
                <TableCell className="font-medium">{k.name}</TableCell>
                <TableCell className="font-mono text-xs">{k.prefix}…</TableCell>
                <TableCell>
                  <Badge variant="secondary">{k.role}</Badge>
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {k.expiresAt ? formatTime(k.expiresAt) : m.common_never()}
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {k.lastUsedAt ? formatTime(k.lastUsedAt) : m.common_never()}
                </TableCell>
                <TableCell className="text-right">
                  <Button variant="ghost" onClick={() => remove(k.id, k.name)}>
                    {m.common_delete()}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {buildingWithAi && (
        <BuildWithAiDialog
          projectSlug={projectSlug}
          canCreateKey
          onClose={() => setBuildingWithAi(false)}
          onCreated={() => void router.invalidate()}
        />
      )}
      {creating && (
        <ApiKeyDialog
          projectSlug={projectSlug}
          onClose={() => setCreating(false)}
          onCreated={() => void router.invalidate()}
        />
      )}
    </main>
  );
}
