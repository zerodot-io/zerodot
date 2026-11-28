// SPDX-License-Identifier: AGPL-3.0-only
import { createFileRoute } from "@tanstack/react-router";
import { AuthForm, safeRedirect } from "../components/auth-form";
import { m } from "../lib/i18n";

export const Route = createFileRoute("/sign-up")({
  validateSearch: (raw: Record<string, unknown>): { redirect?: string } => ({
    redirect: safeRedirect(raw.redirect),
  }),
  head: () => ({ meta: [{ title: m.title_page({ page: m.auth_page_sign_up() }) }] }),
  component: SignUp,
});

function SignUp() {
  const { redirect } = Route.useSearch();
  return <AuthForm mode="sign-up" redirectTo={redirect} />;
}
