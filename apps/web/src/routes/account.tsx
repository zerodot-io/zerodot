// SPDX-License-Identifier: AGPL-3.0-only
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { AccountForm, PasskeyList, PasswordForm } from "../components/auth-settings";
import { TwoFactorSettings } from "../components/two-factor";
import { m } from "../lib/i18n";
import { getHomeFn } from "../server/fns";

/** The login, password and passkeys of the signed-in user. Every user can open it. */
export const Route = createFileRoute("/account")({
  head: () => ({ meta: [{ title: m.title_page({ page: m.nav_account() }) }] }),
  beforeLoad: async () => {
    const home = await getHomeFn();
    if (!home.signedIn) throw redirect({ to: "/sign-in" });
    return { homeSlug: home.slug };
  },
  component: Account,
});

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <h2 className="font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Account() {
  const { homeSlug } = Route.useRouteContext();
  return (
    <main className="reveal mx-auto flex w-full max-w-2xl flex-col gap-8 p-6">
      <header className="flex items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">{m.nav_account()}</h1>
        {homeSlug && (
          <Link
            to="/p/$projectSlug/workflows"
            params={{ projectSlug: homeSlug }}
            search={{ all: true }}
            className="text-muted-foreground transition-colors duration-150 ease-out hover:text-foreground"
          >
            {m.sys_back_to_app()}
          </Link>
        )}
      </header>
      <Section title={m.sys_login()}>
        <AccountForm />
      </Section>
      <Section title={m.sys_password()}>
        <PasswordForm />
      </Section>
      <Section title={m.twofa_title()}>
        <TwoFactorSettings />
      </Section>
      <Section title={m.sys_passkeys()}>
        <PasskeyList />
      </Section>
    </main>
  );
}
