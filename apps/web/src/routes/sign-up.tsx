// SPDX-License-Identifier: AGPL-3.0-only
import { createFileRoute } from "@tanstack/react-router";
import { AuthForm, safeRedirect } from "../components/auth-form";

export const Route = createFileRoute("/sign-up")({
  validateSearch: (raw: Record<string, unknown>): { redirect?: string } => ({
    redirect: safeRedirect(raw.redirect),
  }),
  head: () => ({ meta: [{ title: "Sign up · zerodot" }] }),
  component: SignUp,
});

function SignUp() {
  const { redirect } = Route.useSearch();
  return <AuthForm mode="sign-up" redirectTo={redirect} />;
}
