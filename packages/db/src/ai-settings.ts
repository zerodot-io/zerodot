// SPDX-License-Identifier: AGPL-3.0-only
import { eq, isNotNull } from "drizzle-orm";
import type { Db } from "./client";
import { open, seal } from "./crypto";
import { instanceSetting, projectSettings } from "./schema";

export const AI_PROVIDER_IDS = ["openai", "anthropic", "google", "openai-compatible"] as const;
export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

export type StoredAiProvider = {
  provider: AiProviderId;
  enabled: boolean;
  apiKey: string;
  baseUrl?: string;
  label?: string;
  models?: string[];
};

export type AiProviderUpsert = {
  provider: AiProviderId;
  enabled: boolean;
  /** Empty or undefined preserves the existing saved API key when updating. */
  apiKey?: string;
  baseUrl?: string;
  label?: string;
  models?: string[];
};

export type AiProviderSummary = {
  provider: AiProviderId;
  enabled: boolean;
  hasKey: boolean;
  keyHint: string | null;
  baseUrl: string;
  label: string;
  models: string[];
};

const INSTANCE_AI_PROVIDERS_KEY = "ai_providers";
const INSTANCE_AI_AAD = "instance:ai_providers";

function isProviderId(value: unknown): value is AiProviderId {
  return typeof value === "string" && (AI_PROVIDER_IDS as readonly string[]).includes(value);
}

function normalizeModels(models: unknown): string[] {
  if (!Array.isArray(models)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of models) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function normalizeStoredList(raw: unknown): StoredAiProvider[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredAiProvider[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (!isProviderId(record.provider)) continue;
    out.push({
      provider: record.provider,
      enabled: record.enabled !== false,
      apiKey: typeof record.apiKey === "string" ? record.apiKey : "",
      baseUrl:
        typeof record.baseUrl === "string" && record.baseUrl.trim()
          ? record.baseUrl.trim()
          : undefined,
      label:
        typeof record.label === "string" && record.label.trim() ? record.label.trim() : undefined,
      models: normalizeModels(record.models),
    });
  }
  return out;
}

function keyHint(apiKey: string): string | null {
  if (!apiKey) return null;
  if (apiKey.length < 8) return "••••";
  return `${apiKey.slice(0, 3)}…${apiKey.slice(-4)}`;
}

export function summarizeAiProviders(list: StoredAiProvider[]): AiProviderSummary[] {
  return list.map((item) => ({
    provider: item.provider,
    enabled: item.enabled,
    hasKey: item.apiKey.length > 0,
    keyHint: keyHint(item.apiKey),
    baseUrl: item.baseUrl ?? "",
    label: item.label ?? "",
    models: item.models ?? [],
  }));
}

export function mergeAiProviderUpdate(
  existing: StoredAiProvider[],
  input: AiProviderUpsert,
): StoredAiProvider[] {
  const current = existing.find((item) => item.provider === input.provider);
  const nextKey =
    input.apiKey !== undefined && input.apiKey.trim() !== ""
      ? input.apiKey.trim()
      : (current?.apiKey ?? "");
  if (input.provider !== "openai-compatible" && !nextKey) {
    throw new Error("An API key is required for this provider");
  }
  const baseUrl = input.baseUrl?.trim() || undefined;
  if (input.provider === "openai-compatible" && !baseUrl) {
    throw new Error("A base URL is required for OpenAI-compatible providers");
  }
  if (baseUrl) {
    let parsed: URL;
    try {
      parsed = new URL(baseUrl);
    } catch {
      throw new Error("Base URL must be a valid http or https URL");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Base URL must use http or https");
    }
  }
  const entry: StoredAiProvider = {
    provider: input.provider,
    enabled: input.enabled,
    apiKey: nextKey,
    baseUrl,
    label: input.label?.trim() || undefined,
    models: normalizeModels(input.models),
  };
  const rest = existing.filter((item) => item.provider !== input.provider);
  return [...rest, entry].sort(
    (a, b) => AI_PROVIDER_IDS.indexOf(a.provider) - AI_PROVIDER_IDS.indexOf(b.provider),
  );
}

export function openAiProvidersBlob(
  secretKey: Buffer,
  sealed: Buffer | null | undefined,
  aad: string,
): StoredAiProvider[] {
  if (!sealed) return [];
  return normalizeStoredList(open(secretKey, sealed, aad));
}

export function sealAiProvidersBlob(
  secretKey: Buffer,
  list: StoredAiProvider[],
  aad: string,
): Buffer {
  return seal(secretKey, list, aad);
}

/** Reads the instance-wide encrypted AI providers from `instance_setting`. */
export async function getInstanceAiProviders(
  db: Db,
  secretKey: Buffer,
): Promise<StoredAiProvider[]> {
  const [row] = await db
    .select({ value: instanceSetting.value })
    .from(instanceSetting)
    .where(eq(instanceSetting.key, INSTANCE_AI_PROVIDERS_KEY))
    .limit(1);
  if (!row?.value) return [];
  const sealed = Buffer.from(row.value, "base64");
  return openAiProvidersBlob(secretKey, sealed, INSTANCE_AI_AAD);
}

export async function setInstanceAiProvider(
  db: Db,
  secretKey: Buffer,
  input: AiProviderUpsert,
): Promise<AiProviderSummary[]> {
  const current = await getInstanceAiProviders(db, secretKey);
  const next = mergeAiProviderUpdate(current, input);
  const encoded = sealAiProvidersBlob(secretKey, next, INSTANCE_AI_AAD).toString("base64");
  await db
    .insert(instanceSetting)
    .values({ key: INSTANCE_AI_PROVIDERS_KEY, value: encoded })
    .onConflictDoUpdate({
      target: instanceSetting.key,
      set: { value: encoded, updatedAt: new Date() },
    });
  return summarizeAiProviders(next);
}

export async function removeInstanceAiProvider(
  db: Db,
  secretKey: Buffer,
  provider: AiProviderId,
): Promise<AiProviderSummary[]> {
  const current = await getInstanceAiProviders(db, secretKey);
  const next = current.filter((item) => item.provider !== provider);
  if (next.length === 0) {
    await db.delete(instanceSetting).where(eq(instanceSetting.key, INSTANCE_AI_PROVIDERS_KEY));
  } else {
    const encoded = sealAiProvidersBlob(secretKey, next, INSTANCE_AI_AAD).toString("base64");
    await db
      .insert(instanceSetting)
      .values({ key: INSTANCE_AI_PROVIDERS_KEY, value: encoded })
      .onConflictDoUpdate({
        target: instanceSetting.key,
        set: { value: encoded, updatedAt: new Date() },
      });
  }
  return summarizeAiProviders(next);
}

/** Re-seals all encrypted AI provider settings when rotating ZERODOT_SECRET_KEY. */
export async function rotateAiProvidersSecretKey(
  db: Db,
  oldKey: Buffer,
  newKey: Buffer,
): Promise<number> {
  return db.transaction(async (tx) => {
    let count = 0;
    const [inst] = await tx
      .select({ value: instanceSetting.value })
      .from(instanceSetting)
      .where(eq(instanceSetting.key, INSTANCE_AI_PROVIDERS_KEY))
      .limit(1);
    if (inst?.value) {
      const list = openAiProvidersBlob(oldKey, Buffer.from(inst.value, "base64"), INSTANCE_AI_AAD);
      const resealed = sealAiProvidersBlob(newKey, list, INSTANCE_AI_AAD).toString("base64");
      await tx
        .update(instanceSetting)
        .set({ value: resealed, updatedAt: new Date() })
        .where(eq(instanceSetting.key, INSTANCE_AI_PROVIDERS_KEY));
      count += 1;
    }
    const projects = await tx
      .select({
        organizationId: projectSettings.organizationId,
        aiProvidersEncrypted: projectSettings.aiProvidersEncrypted,
      })
      .from(projectSettings)
      .where(isNotNull(projectSettings.aiProvidersEncrypted));
    for (const row of projects) {
      if (!row.aiProvidersEncrypted) continue;
      const list = openAiProvidersBlob(oldKey, row.aiProvidersEncrypted, row.organizationId);
      await tx
        .update(projectSettings)
        .set({
          aiProvidersEncrypted: sealAiProvidersBlob(newKey, list, row.organizationId),
        })
        .where(eq(projectSettings.organizationId, row.organizationId));
      count += 1;
    }
    return count;
  });
}
