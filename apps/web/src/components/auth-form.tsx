// SPDX-License-Identifier: AGPL-3.0-only

import { FingerPrintIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link, useNavigate } from "@tanstack/react-router";
import { authClient } from "@zerodot/auth/client";
import { Button, Card, Field, FieldGroup, FieldLabel, Input, Logo } from "@zerodot/ui";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { m } from "../lib/i18n";
import { LanguageButton } from "./language-select";
import { ThemeMenu } from "./theme-switch";

/** A path on this site, or nothing. A full URL or `//host` would send the user to another site. */
export function safeRedirect(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return undefined;
  return value;
}

export function AuthForm({
  mode,
  signupOpen = true,
  redirectTo,
}: {
  mode: "sign-in" | "sign-up";
  /** False hides the sign-up link on the sign-in page. */
  signupOpen?: boolean;
  /** Where to go after sign-in or sign-up. A path on this site. */
  redirectTo?: string;
}) {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const isSignUp = mode === "sign-up";
  const search = redirectTo ? { redirect: redirectTo } : undefined;

  const done = useCallback(async () => {
    if (redirectTo) window.location.assign(redirectTo);
    else await navigate({ to: "/" });
  }, [redirectTo, navigate]);

  // Passkey autofill: the browser offers saved passkeys in the email field.
  useEffect(() => {
    if (isSignUp || typeof PublicKeyCredential === "undefined") return;
    let active = true;
    void (async () => {
      if (!(await PublicKeyCredential.isConditionalMediationAvailable?.())) return;
      const result = await authClient.signIn.passkey({ autoFill: true });
      if (active && !result.error) await done();
    })();
    return () => {
      active = false;
    };
  }, [isSignUp, done]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email"));
    const password = String(form.get("password"));
    const result = isSignUp
      ? await authClient.signUp.email({ email, password, name: String(form.get("name")) })
      : await authClient.signIn.email({ email, password });
    setPending(false);
    if (result.error) {
      setError(result.error.message ?? m.common_error_generic());
      return;
    }
    await done();
  }

  async function onPasskey() {
    setError(null);
    setPending(true);
    const result = await authClient.signIn.passkey();
    setPending(false);
    if (result.error) {
      setError(result.error.message ?? m.auth_passkey_failed());
      return;
    }
    await done();
  }

  return (
    <main className="relative grid min-h-svh place-items-center p-4">
      <div className="absolute top-4 right-4 flex gap-1">
        <ThemeMenu />
        <LanguageButton />
      </div>
      <Card className="w-full max-w-sm p-6">
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <Logo className="text-lg" />
          <h1 className="font-semibold">
            {isSignUp ? m.auth_title_sign_up() : m.auth_title_sign_in()}
          </h1>
          <FieldGroup>
            {isSignUp && (
              <Field>
                <FieldLabel htmlFor="name">{m.common_name()}</FieldLabel>
                <Input id="name" name="name" autoComplete="name" required />
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor="email">{m.common_email()}</FieldLabel>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete={isSignUp ? "email" : "email webauthn"}
                required
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="password">{m.common_password()}</FieldLabel>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete={isSignUp ? "new-password" : "current-password webauthn"}
                minLength={8}
                required
              />
            </Field>
          </FieldGroup>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" disabled={pending}>
            {isSignUp ? m.auth_title_sign_up() : m.auth_title_sign_in()}
          </Button>
          {!isSignUp && (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => void onPasskey()}
            >
              <HugeiconsIcon icon={FingerPrintIcon} className="size-4" />
              {m.auth_passkey()}
            </Button>
          )}
          {(isSignUp || signupOpen) && (
            <p className="text-muted-foreground">
              {isSignUp ? m.auth_have_account() : m.auth_no_account()}{" "}
              <Link
                to={isSignUp ? "/sign-in" : "/sign-up"}
                search={search}
                className="font-medium text-foreground"
              >
                {isSignUp ? m.auth_page_sign_in() : m.auth_page_sign_up()}
              </Link>
            </p>
          )}
        </form>
      </Card>
    </main>
  );
}
