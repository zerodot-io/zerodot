// SPDX-License-Identifier: AGPL-3.0-only
import { createFileRoute } from "@tanstack/react-router";
import { AuthForm, safeRedirect } from "../components/auth-form";
import { m } from "../lib/i18n";
import { getSignupOpenFn } from "../server/fns";

export const Route = createFileRoute("/sign-in")({
  validateSearch: (raw: Record<string, unknown>): { redirect?: string } => ({
    redirect: safeRedirect(raw.redirect),
  }),
  head: () => ({ meta: [{ title: m.title_page({ page: m.auth_page_sign_in() }) }] }),
  loader: () => getSignupOpenFn(),
  component: SignIn,
});

function SignIn() {
  const signupOpen = Route.useLoaderData();
  const { redirect } = Route.useSearch();
  // An invite link opens sign-up too, because an invited person can sign up when signup is closed.
  return <AuthForm mode="sign-in" signupOpen={signupOpen || !!redirect} redirectTo={redirect} />;
}
