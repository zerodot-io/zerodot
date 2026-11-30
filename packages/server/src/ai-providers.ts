// SPDX-License-Identifier: AGPL-3.0-only
import type { AiProviderId, AiProviderSummary } from "@zerodot/db";

export type { AiProviderId, AiProviderSummary };
export const AI_PROVIDER_IDS: readonly AiProviderId[] = [
  "openai",
  "anthropic",
  "google",
  "openai-compatible",
];

export type AiProviderCatalogEntry = {
  id: AiProviderId;
  name: string;
  keyPlaceholder: string;
  baseUrlPlaceholder: string;
  requiresBaseUrl: boolean;
  defaultModels: { id: string; label: string }[];
};

export const AI_PROVIDER_CATALOG: Record<AiProviderId, AiProviderCatalogEntry> = {
  anthropic: {
    id: "anthropic",
    name: "Anthropic",
    keyPlaceholder: "sk-ant-...",
    baseUrlPlaceholder: "https://api.anthropic.com/v1",
    requiresBaseUrl: false,
    defaultModels: [
      { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6" },
      { id: "claude-opus-4-6", label: "Claude Opus 4.6" },
      { id: "claude-haiku-4-5", label: "Claude Haiku 4.5" },
    ],
  },
  openai: {
    id: "openai",
    name: "OpenAI",
    keyPlaceholder: "sk-...",
    baseUrlPlaceholder: "https://api.openai.com/v1",
    requiresBaseUrl: false,
    defaultModels: [
      { id: "gpt-5.4", label: "GPT-5.4" },
      { id: "gpt-5.4-mini", label: "GPT-5.4 mini" },
      { id: "gpt-4.1", label: "GPT-4.1" },
      { id: "gpt-4.1-mini", label: "GPT-4.1 mini" },
      { id: "o4-mini", label: "o4-mini" },
    ],
  },
  google: {
    id: "google",
    name: "Google Gemini",
    keyPlaceholder: "AIza...",
    baseUrlPlaceholder: "https://generativelanguage.googleapis.com/v1beta",
    requiresBaseUrl: false,
    defaultModels: [
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
      { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
      { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite" },
    ],
  },
  "openai-compatible": {
    id: "openai-compatible",
    name: "OpenAI-compatible",
    keyPlaceholder: "sk-... (optional for local)",
    baseUrlPlaceholder: "http://localhost:11434/v1",
    requiresBaseUrl: true,
    defaultModels: [],
  },
};

export type AvailableAiModel = {
  /** Encoded selection key: `${provider}:${modelId}`. */
  value: string;
  provider: AiProviderId;
  providerLabel: string;
  modelId: string;
  label: string;
  scope: "project" | "instance";
};

export function encodeModelSelection(provider: AiProviderId, modelId: string): string {
  return `${provider}:${modelId}`;
}

export function decodeModelSelection(
  value: string,
): { provider: AiProviderId; modelId: string } | null {
  const colon = value.indexOf(":");
  if (colon <= 0) return null;
  const provider = value.slice(0, colon);
  const modelId = value.slice(colon + 1).trim();
  if (!modelId || !(AI_PROVIDER_IDS as readonly string[]).includes(provider)) return null;
  return { provider: provider as AiProviderId, modelId };
}

/**
 * Merges project-level and instance-level provider summaries into selectable chat models.
 * A project configuration for a provider overrides the instance configuration for that provider.
 */
export function resolveAvailableModels(
  projectProviders: AiProviderSummary[],
  instanceProviders: AiProviderSummary[],
): AvailableAiModel[] {
  const byProvider = new Map<
    AiProviderId,
    { summary: AiProviderSummary; scope: "project" | "instance" }
  >();
  for (const summary of instanceProviders) {
    byProvider.set(summary.provider, { summary, scope: "instance" });
  }
  for (const summary of projectProviders) {
    byProvider.set(summary.provider, { summary, scope: "project" });
  }

  const out: AvailableAiModel[] = [];
  for (const id of AI_PROVIDER_IDS) {
    const entry = byProvider.get(id);
    if (!entry?.summary.enabled) continue;
    const { summary, scope } = entry;
    if (id === "openai-compatible" ? !summary.baseUrl : !summary.hasKey) continue;

    const meta = AI_PROVIDER_CATALOG[id];
    const providerLabel = summary.label || meta.name;
    const seen = new Set<string>();
    const add = (modelId: string, label: string) => {
      const trimmed = modelId.trim();
      if (!trimmed || seen.has(trimmed)) return;
      seen.add(trimmed);
      out.push({
        value: encodeModelSelection(id, trimmed),
        provider: id,
        providerLabel,
        modelId: trimmed,
        label,
        scope,
      });
    };

    for (const custom of summary.models) {
      const known = meta.defaultModels.find((m) => m.id === custom);
      add(custom, known?.label ?? custom);
    }
    for (const def of meta.defaultModels) {
      add(def.id, def.label);
    }
  }
  return out;
}
