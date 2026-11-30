// SPDX-License-Identifier: AGPL-3.0-only
import { eq } from "drizzle-orm";
import {
  type AiProviderId,
  type AiProviderSummary,
  type AiProviderUpsert,
  mergeAiProviderUpdate,
  openAiProvidersBlob,
  type StoredAiProvider,
  sealAiProvidersBlob,
  summarizeAiProviders,
} from "./ai-settings";
import type { Db } from "./client";
import { projectSettings } from "./schema";

export type ProjectSettings = {
  runRetentionDays: number | null;
  /** IANA time zone. Null uses UTC. */
  timezone: string | null;
};

export function settings(db: Db, organizationId: string, secretKey?: Buffer) {
  const key = () => {
    if (!secretKey) throw new Error("ZERODOT_SECRET_KEY is not set");
    return secretKey;
  };

  async function readAiProviders(): Promise<StoredAiProvider[]> {
    const [row] = await db
      .select({ aiProvidersEncrypted: projectSettings.aiProvidersEncrypted })
      .from(projectSettings)
      .where(eq(projectSettings.organizationId, organizationId))
      .limit(1);
    return openAiProvidersBlob(key(), row?.aiProvidersEncrypted, organizationId);
  }

  async function writeAiProviders(list: StoredAiProvider[]): Promise<AiProviderSummary[]> {
    const encrypted = list.length === 0 ? null : sealAiProvidersBlob(key(), list, organizationId);
    await db
      .insert(projectSettings)
      .values({ organizationId, aiProvidersEncrypted: encrypted })
      .onConflictDoUpdate({
        target: projectSettings.organizationId,
        set: { aiProvidersEncrypted: encrypted },
      });
    return summarizeAiProviders(list);
  }

  return {
    async get(): Promise<ProjectSettings> {
      const [row] = await db
        .select()
        .from(projectSettings)
        .where(eq(projectSettings.organizationId, organizationId))
        .limit(1);
      return {
        runRetentionDays: row?.runRetentionDays ?? null,
        timezone: row?.timezone ?? null,
      };
    },

    async set(patch: Partial<ProjectSettings>): Promise<ProjectSettings> {
      const values = { organizationId, ...patch };
      await db
        .insert(projectSettings)
        .values(values)
        .onConflictDoUpdate({ target: projectSettings.organizationId, set: patch });
      return this.get();
    },

    /** Server-only: decrypted provider configs for this project. */
    getAiProviders: readAiProviders,

    async listAiProviders(): Promise<AiProviderSummary[]> {
      return summarizeAiProviders(await readAiProviders());
    },

    async setAiProvider(input: AiProviderUpsert): Promise<AiProviderSummary[]> {
      const current = await readAiProviders();
      return writeAiProviders(mergeAiProviderUpdate(current, input));
    },

    async removeAiProvider(provider: AiProviderId): Promise<AiProviderSummary[]> {
      const current = await readAiProviders();
      return writeAiProviders(current.filter((item) => item.provider !== provider));
    },
  };
}
