// SPDX-License-Identifier: AGPL-3.0-only
import { authClient } from "@zerodot/auth/client";
import { Button, Field, FieldGroup, FieldLabel, Input, Skeleton, toast } from "@zerodot/ui";
import { type FormEvent, useMemo, useState } from "react";
import { encode } from "uqr";
import { m } from "../lib/i18n";

const QUIET_ZONE = 2;

/** The key inside the `otpauth://` link. The user can type it when the camera does not work. */
function secretFromUri(uri: string): string {
  try {
    return new URL(uri).searchParams.get("secret") ?? "";
  } catch {
    return "";
  }
}

/** A QR code drawn as SVG on this page. The link holds the secret, so it never goes to another site. */
function QrCode({ value }: { value: string }) {
  const qr = useMemo(() => encode(value, { ecc: "M" }), [value]);
  const size = qr.size + QUIET_ZONE * 2;
  const cells: string[] = [];
  qr.data.forEach((row, y) => {
    row.forEach((on, x) => {
      if (on) cells.push(`M${x + QUIET_ZONE} ${y + QUIET_ZONE}h1v1h-1z`);
    });
  });
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={m.twofa_qr_label()}
      shapeRendering="crispEdges"
      className="size-44 shrink-0 rounded-lg bg-white"
    >
      <path d={cells.join("")} fill="#000" />
    </svg>
  );
}

function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <span className="font-medium">{m.twofa_backup_title()}</span>
        <p className="text-muted-foreground">{m.twofa_backup_desc()}</p>
      </div>
      <ul className="grid grid-cols-2 gap-2 font-mono">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Button
          variant="outline"
          onClick={() => {
            void navigator.clipboard
              .writeText(codes.join("\n"))
              .then(() => toast.success(m.common_copied()));
          }}
        >
          {m.common_copy()}
        </Button>
        <Button onClick={onDone}>{m.twofa_backup_saved()}</Button>
      </div>
    </div>
  );
}

type Step =
  | { name: "idle" }
  | { name: "password"; action: "enable" | "disable" | "regenerate" }
  | { name: "scan"; uri: string; codes: string[] }
  | { name: "codes"; codes: string[] };

/** Turns two-factor sign-in on or off, and makes new backup codes. */
export function TwoFactorSettings() {
  const { data: session, isPending, refetch } = authClient.useSession();
  const [step, setStep] = useState<Step>({ name: "idle" });
  const [busy, setBusy] = useState(false);

  if (isPending || !session) return <Skeleton className="h-24 w-full rounded-xl" />;
  const enabled = session.user.twoFactorEnabled === true;

  async function onPassword(
    event: FormEvent<HTMLFormElement>,
    action: "enable" | "disable" | "regenerate",
  ) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password"));
    setBusy(true);
    try {
      if (action === "enable") {
        const { data, error } = await authClient.twoFactor.enable({ password });
        if (error || !data || data.method !== "totp") {
          throw new Error(error?.message ?? m.twofa_could_not_start());
        }
        setStep({ name: "scan", uri: data.totpURI, codes: data.backupCodes });
      } else if (action === "disable") {
        const { error } = await authClient.twoFactor.disable({ password });
        if (error) throw new Error(error.message ?? m.twofa_could_not_disable());
        await refetch();
        setStep({ name: "idle" });
        toast.success(m.twofa_disabled());
      } else {
        const { data, error } = await authClient.twoFactor.generateBackupCodes({ password });
        if (error || !data) throw new Error(error?.message ?? m.twofa_could_not_regenerate());
        setStep({ name: "codes", codes: data.backupCodes });
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : m.common_error_generic());
    } finally {
      setBusy(false);
    }
  }

  async function onVerify(event: FormEvent<HTMLFormElement>, codes: string[]) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("code")).trim();
    setBusy(true);
    const { error } = await authClient.twoFactor.verifyTotp({ code });
    setBusy(false);
    if (error) {
      toast.error(m.twofa_invalid_code());
      return;
    }
    await refetch();
    setStep({ name: "codes", codes });
  }

  return (
    <div className="flex flex-col gap-4 rounded-xl border p-4">
      {step.name === "codes" ? (
        <BackupCodes codes={step.codes} onDone={() => setStep({ name: "idle" })} />
      ) : step.name === "scan" ? (
        <form
          onSubmit={(event) => void onVerify(event, step.codes)}
          className="flex flex-col gap-4"
        >
          <p className="text-muted-foreground">{m.twofa_scan()}</p>
          <div className="flex flex-wrap items-start gap-4">
            <QrCode value={step.uri} />
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-muted-foreground">{m.twofa_key()}</span>
              <code className="font-mono break-all">{secretFromUri(step.uri)}</code>
            </div>
          </div>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="twofa-code">{m.twofa_code()}</FieldLabel>
              <Input
                id="twofa-code"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
              />
            </Field>
          </FieldGroup>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              {m.twofa_verify()}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setStep({ name: "idle" })}>
              {m.common_cancel()}
            </Button>
          </div>
        </form>
      ) : step.name === "password" ? (
        <form
          method="post"
          onSubmit={(event) => void onPassword(event, step.action)}
          className="flex flex-col gap-4"
        >
          {step.action !== "enable" && (
            <p className="text-muted-foreground">{m.twofa_password_hint()}</p>
          )}
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="twofa-password">{m.common_password()}</FieldLabel>
              <Input
                id="twofa-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
            </Field>
          </FieldGroup>
          <div className="flex gap-2">
            <Button
              type="submit"
              variant={step.action === "disable" ? "destructive" : "default"}
              disabled={busy}
            >
              {step.action === "disable" ? m.twofa_turn_off() : m.twofa_continue()}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setStep({ name: "idle" })}>
              {m.common_cancel()}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <span className="font-medium">{enabled ? m.twofa_enabled() : m.twofa_title()}</span>
            {!enabled && <span className="text-muted-foreground">{m.twofa_desc()}</span>}
          </div>
          <div className="flex gap-2">
            {enabled ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => setStep({ name: "password", action: "regenerate" })}
                >
                  {m.twofa_backup_new()}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setStep({ name: "password", action: "disable" })}
                >
                  {m.twofa_turn_off()}
                </Button>
              </>
            ) : (
              <Button onClick={() => setStep({ name: "password", action: "enable" })}>
                {m.twofa_turn_on()}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
