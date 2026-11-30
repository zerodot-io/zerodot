// SPDX-License-Identifier: AGPL-3.0-only

import { AiMagicIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  AI_PROVIDER_CATALOG,
  type AiProviderId,
  type AiProviderSummary,
} from "@zerodot/server/ai-providers";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldLabel,
  Input,
  Skeleton,
  Switch,
  toast,
} from "@zerodot/ui";
import { type FormEvent, useState } from "react";
import { m } from "../lib/i18n";

export type AiProviderSaveInput = {
  provider: AiProviderId;
  enabled: boolean;
  apiKey?: string;
  baseUrl?: string;
  label?: string;
  models?: string[];
};

const DISPLAY_ORDER: readonly AiProviderId[] = [
  "anthropic",
  "openai",
  "google",
  "openai-compatible",
];

function providerIconName(id: AiProviderId): string {
  switch (id) {
    case "anthropic":
      return "claude-ai";
    case "google":
      return "google";
    default:
      return "openai";
  }
}

function providerIconUrl(id: AiProviderId): string {
  return `https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/${providerIconName(id)}.svg`;
}

function parseModels(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Encrypted AI provider configuration card, shared by System -> Instance and Project -> Settings.
 * Secrets are never sent back to the browser; only masked hints are shown.
 */
export function AiProvidersSection({
  title = m.ai_providers_title(),
  description,
  providers,
  canEdit = true,
  onSave,
  onRemove,
}: {
  title?: string;
  description: string;
  /** Null while loading. */
  providers: AiProviderSummary[] | null;
  canEdit?: boolean;
  onSave: (input: AiProviderSaveInput) => Promise<void>;
  onRemove: (provider: AiProviderId) => Promise<void>;
}) {
  const [editing, setEditing] = useState<AiProviderId | null>(null);
  const [busyProvider, setBusyProvider] = useState<AiProviderId | null>(null);

  const byId = new Map<AiProviderId, AiProviderSummary>();
  for (const item of providers ?? []) byId.set(item.provider, item);

  async function toggleEnabled(summary: AiProviderSummary, enabled: boolean) {
    setBusyProvider(summary.provider);
    try {
      await onSave({
        provider: summary.provider,
        enabled,
        baseUrl: summary.baseUrl || undefined,
        label: summary.label || undefined,
        models: summary.models,
      });
      toast.success(m.ai_providers_saved());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : m.common_error_generic());
    } finally {
      setBusyProvider(null);
    }
  }

  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="flex items-center gap-2 font-semibold">
          <HugeiconsIcon
            icon={AiMagicIcon}
            className="size-4 shrink-0 text-primary"
            aria-label="AI"
          />
          {title}
        </h2>
        <p className="max-w-prose text-pretty text-sm text-muted-foreground">{description}</p>
      </div>
      {providers === null ? (
        <div className="divide-y overflow-hidden rounded-xl border">
          {DISPLAY_ORDER.map((id) => (
            <div key={id} className="flex items-center justify-between gap-4 p-4">
              <div className="flex flex-col gap-2 py-0.5">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-4 w-52 max-w-full" />
              </div>
              <Skeleton className="h-8 w-24 rounded-md" />
            </div>
          ))}
        </div>
      ) : (
        <div className="divide-y overflow-hidden rounded-xl border">
          {DISPLAY_ORDER.map((id) => {
            const meta = AI_PROVIDER_CATALOG[id];
            const summary = byId.get(id);
            const configured = Boolean(
              summary && (id === "openai-compatible" ? summary.baseUrl : summary.hasKey),
            );
            const isBusy = busyProvider === id;
            const displayName = summary?.label ? `${meta.name} · ${summary.label}` : meta.name;

            return (
              <div
                key={id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <img
                      src={providerIconUrl(id)}
                      alt={meta.name}
                      className="size-4 shrink-0 rounded-sm"
                    />
                    <span className="font-medium">{displayName}</span>
                    {configured && summary ? (
                      <>
                        <Badge variant={summary.enabled ? "secondary" : "outline"}>
                          {summary.enabled ? m.ai_providers_enabled() : m.ai_providers_disabled()}
                        </Badge>
                        {summary.keyHint && (
                          <span className="font-mono text-xs text-muted-foreground">
                            {summary.keyHint}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {m.ai_providers_not_configured()}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                    {summary?.baseUrl && <span className="font-mono">{summary.baseUrl}</span>}
                    {summary && summary.models.length > 0 ? (
                      <span>{summary.models.join(", ")}</span>
                    ) : (
                      meta.defaultModels.length > 0 && (
                        <span>{meta.defaultModels.map((model) => model.id).join(", ")}</span>
                      )
                    )}
                  </div>
                </div>
                {canEdit && (
                  <div className="flex items-center gap-3">
                    {configured && summary && (
                      <Switch
                        aria-label={`${meta.name} ${m.ai_providers_enabled()}`}
                        checked={summary.enabled}
                        disabled={isBusy}
                        onCheckedChange={(checked) => void toggleEnabled(summary, checked)}
                      />
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => setEditing(id)}
                    >
                      {configured ? m.ai_providers_edit() : m.ai_providers_configure()}
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {editing && (
        <ProviderEditDialog
          key={editing}
          providerId={editing}
          existing={byId.get(editing) ?? null}
          onClose={() => setEditing(null)}
          onSave={onSave}
          onRemove={onRemove}
        />
      )}
    </section>
  );
}

function ProviderEditDialog({
  providerId,
  existing,
  onClose,
  onSave,
  onRemove,
}: {
  providerId: AiProviderId;
  existing: AiProviderSummary | null;
  onClose: () => void;
  onSave: (input: AiProviderSaveInput) => Promise<void>;
  onRemove: (provider: AiProviderId) => Promise<void>;
}) {
  const meta = AI_PROVIDER_CATALOG[providerId];
  const configured = Boolean(
    existing && (providerId === "openai-compatible" ? existing.baseUrl : existing.hasKey),
  );
  const [enabled, setEnabled] = useState(existing?.enabled ?? true);
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(existing?.baseUrl ?? "");
  const [label, setLabel] = useState(existing?.label ?? "");
  const [modelsText, setModelsText] = useState(existing?.models.join(", ") ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      await onSave({
        provider: providerId,
        enabled,
        apiKey: apiKey.trim() || undefined,
        baseUrl: baseUrl.trim() || undefined,
        label: label.trim() || undefined,
        models: parseModels(modelsText),
      });
      toast.success(m.ai_providers_saved());
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : m.common_error_generic());
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    setError(null);
    setPending(true);
    try {
      await onRemove(providerId);
      toast.success(m.ai_providers_removed());
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : m.common_error_generic());
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="default">
        <DialogHeader>
          <DialogTitle>{meta.name}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5">
            <span className="text-sm font-medium">{m.ai_providers_enabled()}</span>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </div>

          <Field>
            <FieldLabel htmlFor="ai-api-key">{m.ai_providers_api_key()}</FieldLabel>
            <Input
              id="ai-api-key"
              type="password"
              autoComplete="off"
              placeholder={existing?.hasKey ? m.ai_providers_api_key_keep() : meta.keyPlaceholder}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="ai-base-url">
              {meta.requiresBaseUrl
                ? m.ai_providers_base_url()
                : m.ai_providers_base_url_optional()}
            </FieldLabel>
            <Input
              id="ai-base-url"
              type="url"
              placeholder={meta.baseUrlPlaceholder}
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
            />
          </Field>

          {providerId === "openai-compatible" && (
            <Field>
              <FieldLabel htmlFor="ai-label">{m.ai_providers_label()}</FieldLabel>
              <Input
                id="ai-label"
                placeholder="OpenRouter, Ollama, vLLM…"
                value={label}
                onChange={(event) => setLabel(event.target.value)}
              />
            </Field>
          )}

          <Field>
            <FieldLabel htmlFor="ai-models">{m.ai_providers_models()}</FieldLabel>
            <Input
              id="ai-models"
              placeholder={
                meta.defaultModels.length > 0
                  ? meta.defaultModels.map((item) => item.id).join(", ")
                  : "llama3.3, qwen2.5-coder:14b"
              }
              value={modelsText}
              onChange={(event) => setModelsText(event.target.value)}
            />
            <FieldDescription>{m.ai_providers_models_help()}</FieldDescription>
          </Field>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between gap-2">
            <div>
              {configured && (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  disabled={pending}
                  onClick={() => void remove()}
                >
                  {m.ai_providers_remove()}
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" disabled={pending} onClick={onClose}>
                {m.common_cancel()}
              </Button>
              <Button type="submit" disabled={pending}>
                {m.common_save()}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
