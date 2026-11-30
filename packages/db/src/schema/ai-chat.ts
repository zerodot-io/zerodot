// SPDX-License-Identifier: AGPL-3.0-only
import { sql } from "drizzle-orm";
import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organization, user } from "./auth";
import { workflow } from "./workflow";

/** Saved AI chat conversations, scoped to one project and one user. */
export const aiChatThread = pgTable(
  "ai_chat_thread",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workflowId: uuid("workflow_id").references(() => workflow.id, { onDelete: "set null" }),
    title: text("title").notNull().default("New chat"),
    messages: jsonb("messages").$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_chat_thread_org_user_idx").on(t.organizationId, t.userId, t.updatedAt)],
);
