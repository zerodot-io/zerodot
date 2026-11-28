// SPDX-License-Identifier: AGPL-3.0-only

import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { authClient } from "@zerodot/auth/client";
import { Button, Card, Logo } from "@zerodot/ui";
import { type ReactNode, useState } from "react";
import { acceptInviteFn, declineInviteFn, getInviteFn } from "../server/members-fns";

export const Route = createFileRoute("/invite/$invitationId")({
  head: () => ({ meta: [{ title: "Invitation · zerodot" }] }),
  loader: ({ params }) => getInviteFn({ data: { invitationId: params.invitationId } }),
  component: Invite,
});

const CLOSED: Record<string, string> = {
  "not-found": "This invitation does not exist.",
  expired: "This invitation has expired. Ask an owner or an admin for a new link.",
  cancelled: "This invitation was cancelled. Ask an owner or an admin for a new link.",
  declined: "This invitation was declined.",
  used: "This invitation was already used.",
};

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-svh place-items-center p-4">
      <Card className="flex w-full max-w-sm flex-col gap-4 p-6">
        <Logo className="text-lg" />
        {children}
      </Card>
    </main>
  );
}

function Invite() {
  const invite = Route.useLoaderData();
  const { invitationId } = Route.useParams();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const redirect = `/invite/${invitationId}`;

  async function accept() {
    setError(null);
    setPending(true);
    try {
      const { slug } = await acceptInviteFn({ data: { invitationId } });
      await navigate({ to: "/p/$projectSlug/workflows", params: { projectSlug: slug } });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setPending(false);
    }
  }

  async function decline() {
    setError(null);
    setPending(true);
    try {
      await declineInviteFn({ data: { invitationId } });
      await navigate({ to: "/" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setPending(false);
    }
  }

  async function switchAccount() {
    await authClient.signOut();
    await navigate({ to: "/sign-in", search: { redirect } });
  }

  if (invite.state === "not-found") {
    return (
      <Shell>
        <h1 className="font-semibold">Invitation</h1>
        <p className="text-muted-foreground">{CLOSED["not-found"]}</p>
        <Link to="/" className="font-medium">
          Go to zerodot
        </Link>
      </Shell>
    );
  }

  const closed = CLOSED[invite.state];
  if (closed) {
    return (
      <Shell>
        <h1 className="font-semibold">Join {invite.projectName}</h1>
        <p className="text-muted-foreground">{closed}</p>
        <Link to="/" className="font-medium">
          Go to zerodot
        </Link>
      </Shell>
    );
  }

  const project = invite.projectName;
  return (
    <Shell>
      <h1 className="font-semibold">Join {project}</h1>
      {invite.state === "signed-out" && (
        <>
          <p className="text-muted-foreground">
            You are invited to the project {project}. Sign in or sign up with {invite.email} to
            join.
          </p>
          <Button render={<Link to="/sign-in" search={{ redirect }} />}>Sign in</Button>
          <Button variant="outline" render={<Link to="/sign-up" search={{ redirect }} />}>
            Sign up
          </Button>
        </>
      )}
      {invite.state === "wrong-email" && (
        <>
          <p className="text-muted-foreground">
            This invitation is for a different email address. You are signed in as{" "}
            {invite.viewerEmail}.
          </p>
          <Button onClick={() => void switchAccount()}>Sign in with another account</Button>
          <Link to="/" className="font-medium">
            Go to zerodot
          </Link>
        </>
      )}
      {invite.state === "valid" && (
        <>
          <p className="text-muted-foreground">
            You are invited to the project {project} as {invite.role ?? "member"}.
          </p>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <Button disabled={pending} onClick={() => void accept()}>
            Accept
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => void decline()}>
            Decline
          </Button>
        </>
      )}
    </Shell>
  );
}
