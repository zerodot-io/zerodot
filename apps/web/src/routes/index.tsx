// SPDX-License-Identifier: AGPL-3.0-only
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { authClient } from "@zerodot/auth/client";
import { Button, Card, Logo } from "@zerodot/ui";
import { m } from "../lib/i18n";
import { getHomeFn } from "../server/fns";

export const Route = createFileRoute("/")({
  beforeLoad: async () => {
    const home = await getHomeFn();
    if (!home.signedIn) throw redirect({ to: "/sign-in" });
    // A signed-in user can have no project (for example after leaving the last one).
    if (!home.slug) return;
    throw redirect({
      to: "/p/$projectSlug/workflows",
      params: { projectSlug: home.slug },
      search: { all: true },
    });
  },
  component: NoProject,
});

function NoProject() {
  const navigate = useNavigate();
  return (
    <main className="grid min-h-svh place-items-center p-4">
      <Card className="flex w-full max-w-sm flex-col gap-4 p-6">
        <Logo className="text-lg" />
        <h1 className="font-semibold">{m.project_no_project()}</h1>
        <p className="text-muted-foreground">
          You are not in a project. Open an invite link from an owner or an admin to join one.
        </p>
        <Button
          variant="outline"
          onClick={() => void authClient.signOut().then(() => navigate({ to: "/sign-in" }))}
        >
          Sign out
        </Button>
      </Card>
    </main>
  );
}
