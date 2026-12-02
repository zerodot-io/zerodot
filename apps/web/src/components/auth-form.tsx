// SPDX-License-Identifier: AGPL-3.0-only

import { FingerPrintIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link, useNavigate } from "@tanstack/react-router";
import { authClient, MIN_PASSWORD_LENGTH } from "@zerodot/auth/client";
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
  /** True after the password was right and the account asks for a second code. */
  const [needsCode, setNeedsCode] = useState(false);
  const [useBackup, setUseBackup] = useState(false);
  /** False until React runs. A submit before that would skip onSubmit. */
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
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
    if (result.data && "twoFactorRedirect" in result.data && result.data.twoFactorRedirect) {
      setNeedsCode(true);
      return;
    }
    await done();
  }

  async function onCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    const code = String(new FormData(event.currentTarget).get("code")).trim();
    const result = useBackup
      ? await authClient.twoFactor.verifyBackupCode({ code })
      : await authClient.twoFactor.verifyTotp({ code });
    setPending(false);
    if (result.error) {
      const { code: errorCode, status } = result.error;
      if (
        errorCode === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE" ||
        errorCode === "INVALID_TWO_FACTOR_COOKIE"
      ) {
        // The code step is over. Go back to the password step.
        setNeedsCode(false);
        setUseBackup(false);
        setError(
          errorCode === "INVALID_TWO_FACTOR_COOKIE" ? m.twofa_expired() : m.twofa_too_many_codes(),
        );
      } else if (errorCode === "ACCOUNT_TEMPORARILY_LOCKED") {
        setError(m.twofa_locked());
      } else if (status === 429) {
        setError(m.twofa_rate_limited());
      } else {
        setError(m.twofa_invalid_code());
      }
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
        {needsCode ? (
          <form method="post" onSubmit={onCode} className="flex flex-col gap-4">
            <Logo className="text-lg" />
            <h1 className="font-semibold">{m.twofa_title()}</h1>
            <p className="text-muted-foreground">
              {useBackup ? m.twofa_sign_in_backup() : m.twofa_sign_in_app()}
            </p>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="code">
                  {useBackup ? m.twofa_backup_code() : m.twofa_code()}
                </FieldLabel>
                <Input
                  key={useBackup ? "backup" : "totp"}
                  id="code"
                  name="code"
                  autoComplete={useBackup ? "off" : "one-time-code"}
                  inputMode={useBackup ? "text" : "numeric"}
                  autoFocus
                  required
                />
              </Field>
            </FieldGroup>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" disabled={pending || !hydrated}>
              {m.twofa_verify()}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setError(null);
                setUseBackup(!useBackup);
              }}
            >
              {useBackup ? m.twofa_use_app() : m.twofa_use_backup()}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setError(null);
                setNeedsCode(false);
                setUseBackup(false);
              }}
            >
              {m.twofa_back()}
            </Button>
          </form>
        ) : (
          <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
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
                  minLength={MIN_PASSWORD_LENGTH}
                  required
                />
              </Field>
            </FieldGroup>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" disabled={pending || !hydrated}>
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
        )}
      </Card>
    </main>
  );
}
