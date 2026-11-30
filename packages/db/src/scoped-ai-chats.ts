// SPDX-License-Identifier: AGPL-3.0-only
import { and, desc, eq, sql } from "drizzle-orm";
import type { Db } from "./client";
import { aiChatThread } from "./schema";

export type AiChatThreadSummary = {
  id: string;
  title: string;
  workflowId: string | null;
  messageCount: number;
  createdAt: Date;
  updatedAt: Date;
};

export type AiChatThreadDetail = {
  id: string;
  title: string;
  workflowId: string | null;
  messages: unknown[];
  createdAt: Date;
  updatedAt: Date;
};

const DEFAULT_LIMIT = 30;

export function aiChats(db: Db, organizationId: string) {
  return {
    async listForUser(userId: string, limit = DEFAULT_LIMIT): Promise<AiChatThreadSummary[]> {
      const rows = await db
        .select({
          id: aiChatThread.id,
          title: aiChatThread.title,
          workflowId: aiChatThread.workflowId,
          messageCount: sql<number>`jsonb_array_length(${aiChatThread.messages})::int`,
          createdAt: aiChatThread.createdAt,
          updatedAt: aiChatThread.updatedAt,
        })
        .from(aiChatThread)
        .where(
          and(eq(aiChatThread.organizationId, organizationId), eq(aiChatThread.userId, userId)),
        )
        .orderBy(desc(aiChatThread.updatedAt))
        .limit(limit);
      return rows;
    },

    async getForUser(userId: string, id: string): Promise<AiChatThreadDetail | null> {
      const [row] = await db
        .select({
          id: aiChatThread.id,
          title: aiChatThread.title,
          workflowId: aiChatThread.workflowId,
          messages: aiChatThread.messages,
          createdAt: aiChatThread.createdAt,
          updatedAt: aiChatThread.updatedAt,
        })
        .from(aiChatThread)
        .where(
          and(
            eq(aiChatThread.organizationId, organizationId),
            eq(aiChatThread.userId, userId),
            eq(aiChatThread.id, id),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async saveForUser(
      userId: string,
      input: {
        id: string;
        title: string;
        workflowId?: string | null;
        messages: unknown[];
      },
    ): Promise<AiChatThreadSummary> {
      const now = new Date();
      // Atomic upsert: concurrent writers (background turn onStepEnd/onEnd + client saves + resume re-save)
      // must not race a plain insert and hit ai_chat_thread_pkey duplicate-key.
      const set: {
        title: string;
        messages: unknown[];
        updatedAt: Date;
        workflowId?: string | null;
      } = {
        title: input.title,
        messages: input.messages,
        updatedAt: now,
      };
      if (input.workflowId !== undefined) set.workflowId = input.workflowId;

      const [row] = await db
        .insert(aiChatThread)
        .values({
          id: input.id,
          organizationId,
          userId,
          title: input.title,
          workflowId: input.workflowId ?? null,
          messages: input.messages,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: aiChatThread.id,
          set,
          where: and(
            eq(aiChatThread.organizationId, organizationId),
            eq(aiChatThread.userId, userId),
          ),
        })
        .returning({
          id: aiChatThread.id,
          title: aiChatThread.title,
          workflowId: aiChatThread.workflowId,
          messageCount: sql<number>`jsonb_array_length(${aiChatThread.messages})::int`,
          createdAt: aiChatThread.createdAt,
          updatedAt: aiChatThread.updatedAt,
        });
      if (!row) throw new Error("upsert returned no row");
      return row;
    },

    async removeForUser(userId: string, id: string): Promise<boolean> {
      const [deleted] = await db
        .delete(aiChatThread)
        .where(
          and(
            eq(aiChatThread.organizationId, organizationId),
            eq(aiChatThread.userId, userId),
            eq(aiChatThread.id, id),
          ),
        )
        .returning({ id: aiChatThread.id });
      return Boolean(deleted);
    },
  };
}
