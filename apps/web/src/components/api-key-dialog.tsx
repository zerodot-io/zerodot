// SPDX-License-Identifier: AGPL-3.0-only
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Field,
  FieldLabel,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@zerodot/ui";
import { type FormEvent, useState } from "react";
import { m } from "../lib/i18n";
import { createApiKeyFn } from "../server/api-key-fns";

type Role = "member" | "admin";

/** Functions, not constants: the labels depend on the locale of the request. */
function getExpiry(): { value: string; label: string; days: number | null }[] {
  return [
    { value: "never", label: m.apikey_expiry_never(), days: null },
    { value: "30", label: m.apikey_expiry_30(), days: 30 },
    { value: "90", label: m.apikey_expiry_90(), days: 90 },
    { value: "365", label: m.apikey_expiry_365(), days: 365 },
  ];
}

function getRoles(): { value: Role; label: string }[] {
  return [
    { value: "member", label: m.apikey_role_member() },
    { value: "admin", label: m.apikey_role_admin() },
  ];
}

/** Makes a key. The full key shows once, after it is made. */
export function ApiKeyDialog({
  projectSlug,
  onClose,
  onCreated,
}: {
  projectSlug: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const EXPIRY = getExpiry();
  const ROLES = getRoles();
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [expiry, setExpiry] = useState<string>("90");
  const [created, setCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const days = EXPIRY.find((e) => e.value === expiry)?.days ?? null;
      const result = await createApiKeyFn({
        data: { projectSlug, name, role, expiresInDays: days },
      });
      setCreated(result.key);
      onCreated();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : m.apikey_create_failed());
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{created ? m.apikey_copy_title() : m.apikeys_new()}</DialogTitle>
        </DialogHeader>
        {created ? (
          <div className="flex flex-col gap-3">
            <p className="text-muted-foreground">{m.apikey_shown_once()}</p>
            <code className="break-all rounded-md bg-muted p-2 font-mono text-xs">{created}</code>
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={async () => {
                  await navigator.clipboard.writeText(created);
                  setCopied(true);
                }}
              >
                {copied ? m.common_copied() : m.common_copy()}
              </Button>
              <Button onClick={onClose}>{m.common_done()}</Button>
            </div>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="flex flex-col gap-3">
            <Field>
              <FieldLabel htmlFor="api-key-name">{m.common_name()}</FieldLabel>
              <Input
                id="api-key-name"
                value={name}
                required
                placeholder="CI deploy"
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="api-key-role">{m.apikeys_role()}</FieldLabel>
              <Select
                value={role}
                items={ROLES.map((r) => ({ value: r.value, label: r.label }))}
                onValueChange={(value) => value && setRole(value as Role)}
              >
                <SelectTrigger id="api-key-role">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROLES.map((r) => (
                    <SelectItem key={r.value} value={r.value}>
                      {r.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="api-key-expiry">{m.apikeys_expires()}</FieldLabel>
              <Select
                value={expiry}
                items={EXPIRY.map((e) => ({ value: e.value, label: e.label }))}
                onValueChange={(value) => value && setExpiry(value)}
              >
                <SelectTrigger id="api-key-expiry">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EXPIRY.map((e) => (
                    <SelectItem key={e.value} value={e.value}>
                      {e.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                {m.common_cancel()}
              </Button>
              <Button type="submit" disabled={pending}>
                {m.apikey_create()}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
