// SPDX-License-Identifier: AGPL-3.0-only
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { apiKeys } from "./api-keys";
import type { BlobSetup } from "./blob-setup";
import type { Db } from "./client";
import {
  invitation,
  member,
  organization,
  projectSettings,
  run,
  trigger,
  user,
  workflow,
  workflowShare,
} from "./schema";
import { aiChats } from "./scoped-ai-chats";
import { credentials } from "./scoped-credentials";
import { runs } from "./scoped-runs";
import { settings } from "./scoped-settings";
import { stats } from "./scoped-stats";
import { tables } from "./scoped-tables";
import { variables } from "./scoped-variables";
import { workflows } from "./scoped-workflows";

export type { NewRun, NodeResultInput, RunListItem, RunNodeResultRow, RunRow } from "./scoped-runs";
export type {
  ErrorGroup,
  NodeAggregate,
  RunAggregate,
  StatsFilter,
  TimeseriesPoint,
  WorkflowStatsRow,
} from "./scoped-stats";
export type {
  GraphTriggerNode,
  TriggerRow,
  WorkflowRow,
  WorkflowShareRow,
  WorkflowVersionRow,
} from "./scoped-workflows";

/**
 * The only way route handlers read or write zerodot data.
 * Every query carries `organizationId`.
 */
export function forOrganization(
  db: Db,
  organizationId: string,
  options: {
    secretKey?: Buffer;
    tableMaxRows?: number;
    /** Blob store for large and binary node data. Not set: use `setBlobSetup`. Null: none. */
    blobs?: BlobSetup | null;
  } = {},
) {
  if (!organizationId) throw new Error("organizationId is required");
  return {
    organizationId,
    workflows: workflows(db, organizationId),
    aiChats: aiChats(db, organizationId),
    apiKeys: apiKeys(db, organizationId),
    runs: runs(db, organizationId, options.blobs),
    credentials: credentials(db, organizationId, options.secretKey),
    variables: variables(db, organizationId),
    settings: settings(db, organizationId, options.secretKey),
    stats: stats(db, organizationId),
    tables: tables(db, organizationId, { maxRows: options.tableMaxRows }),
  };
}

export type OrganizationScope = ReturnType<typeof forOrganization>;

/**
 * Webhook lookup. The caller has no session, so the organization comes from the trigger.
 * The token is the path of the trigger node when it has one, or its generated token.
 * Returns null when the token is unknown. The caller checks `active` and `publishedVersionId`.
 */
export async function findWebhookTrigger(db: Db, token: string) {
  const [row] = await db
    .select({
      triggerId: trigger.id,
      organizationId: trigger.organizationId,
      workflowId: trigger.workflowId,
      config: trigger.config,
      active: workflow.active,
      publishedVersionId: workflow.publishedVersionId,
    })
    .from(trigger)
    .innerJoin(workflow, eq(trigger.workflowId, workflow.id))
    .where(
      and(
        eq(trigger.type, "webhook"),
        sql`coalesce(nullif(${trigger.config}->>'path', ''), ${trigger.config}->>'token') = ${token}`,
      ),
    )
    .limit(1);
  if (!row) return null;
  const config = row.config as Record<string, unknown>;
  return { ...row, nodeId: String(config.nodeId ?? ""), nodeType: String(config.nodeType ?? "") };
}

/** Batch webhook lookup by path/token for publish validation. */
export async function findWebhookTriggers(db: Db, tokens: string[]) {
  const unique = [...new Set(tokens)];
  if (unique.length === 0) return [];
  const rows = await db
    .select({
      triggerId: trigger.id,
      organizationId: trigger.organizationId,
      workflowId: trigger.workflowId,
      config: trigger.config,
    })
    .from(trigger)
    .where(
      and(
        eq(trigger.type, "webhook"),
        inArray(
          sql`coalesce(nullif(${trigger.config}->>'path', ''), ${trigger.config}->>'token')`,
          unique,
        ),
      ),
    );
  return rows.map((row) => {
    const config = row.config as Record<string, unknown>;
    const address = (typeof config.path === "string" && config.path) || String(config.token ?? "");
    return { ...row, address, nodeId: String(config.nodeId ?? "") };
  });
}

/** The share link of a token. The caller has no session. Null when the token is unknown. */
export async function findWorkflowShare(db: Db, token: string) {
  const [row] = await db
    .select({
      file: workflowShare.file,
      passwordHash: workflowShare.passwordHash,
      singleUse: workflowShare.singleUse,
      usedAt: workflowShare.usedAt,
    })
    .from(workflowShare)
    .where(eq(workflowShare.id, token))
    .limit(1);
  return row ?? null;
}

/**
 * Marks a single-use share link as used and returns its file. Null when another read used it
 * first, so only one read gets the file.
 */
export async function useWorkflowShare(db: Db, token: string) {
  const [row] = await db
    .update(workflowShare)
    .set({ usedAt: new Date() })
    .where(and(eq(workflowShare.id, token), isNull(workflowShare.usedAt)))
    .returning({ file: workflowShare.file });
  return row ?? null;
}

/** Resolve a project slug to an organization the user belongs to. Null if not a member. */
export async function resolveMembership(db: Db, userId: string, slug: string) {
  const [row] = await db
    .select({
      organizationId: organization.id,
      name: organization.name,
      slug: organization.slug,
      role: member.role,
    })
    .from(member)
    .innerJoin(organization, eq(member.organizationId, organization.id))
    .where(and(eq(member.userId, userId), eq(organization.slug, slug)))
    .limit(1);
  return row ?? null;
}

/** All projects a user belongs to. One query. */
export async function listMemberships(db: Db, userId: string) {
  return db
    .select({
      organizationId: organization.id,
      name: organization.name,
      slug: organization.slug,
      role: member.role,
    })
    .from(member)
    .innerJoin(organization, eq(member.organizationId, organization.id))
    .where(eq(member.userId, userId))
    .orderBy(asc(member.createdAt));
}

export async function hasPendingInvitation(db: Db, email: string): Promise<boolean> {
  const rows = await db
    .select({ id: invitation.id })
    .from(invitation)
    .where(and(eq(invitation.email, email.toLowerCase()), eq(invitation.status, "pending")))
    .limit(1);
  return rows.length > 0;
}

/** Oldest project the user belongs to. Used as the default active project. */
export async function firstOrganizationId(db: Db, userId: string): Promise<string | null> {
  const [row] = await db
    .select({ organizationId: member.organizationId })
    .from(member)
    .where(eq(member.userId, userId))
    .orderBy(asc(member.createdAt))
    .limit(1);
  return row?.organizationId ?? null;
}

export type CronScheduleRow = {
  triggerId: string;
  workflowId: string;
  organizationId: string;
  nodeId: string;
  expression: string;
  timezone: string;
};

function toSchedule(row: {
  triggerId: string;
  workflowId: string;
  organizationId: string;
  config: unknown;
  workflowTimezone: string | null;
  projectTimezone: string | null;
}): CronScheduleRow {
  const config = row.config as { nodeId?: string; expression?: string; timezone?: string };
  return {
    triggerId: row.triggerId,
    workflowId: row.workflowId,
    organizationId: row.organizationId,
    nodeId: config.nodeId ?? "",
    expression: config.expression ?? "",
    // The node, then the workflow, then the project. An empty value falls through.
    timezone: config.timezone || row.workflowTimezone || row.projectTimezone || "UTC",
  };
}

/** Cron triggers of the active workflows that have a published version. Used at worker start. */
export async function listActiveCronSchedules(db: Db): Promise<CronScheduleRow[]> {
  return listCronSchedulesWhere(db);
}

/** All active cron schedules of one project. Used when the project time zone changes. */
export async function listProjectCronSchedules(
  db: Db,
  organizationId: string,
): Promise<CronScheduleRow[]> {
  return listCronSchedulesWhere(db, eq(trigger.organizationId, organizationId));
}

async function listCronSchedulesWhere(
  db: Db,
  extra?: ReturnType<typeof eq>,
): Promise<CronScheduleRow[]> {
  const rows = await db
    .select({
      triggerId: trigger.id,
      workflowId: trigger.workflowId,
      organizationId: trigger.organizationId,
      config: trigger.config,
      workflowTimezone: workflow.timezone,
      projectTimezone: projectSettings.timezone,
    })
    .from(trigger)
    .innerJoin(workflow, eq(trigger.workflowId, workflow.id))
    .leftJoin(projectSettings, eq(projectSettings.organizationId, trigger.organizationId))
    .where(
      and(
        extra,
        eq(trigger.type, "cron"),
        eq(workflow.active, true),
        isNotNull(workflow.publishedVersionId),
      ),
    );
  return rows.map(toSchedule);
}

/** The schedules one workflow needs now. Empty when it is not active or not published. */
export async function listWorkflowCronSchedules(
  db: Db,
  organizationId: string,
  workflowId: string,
): Promise<CronScheduleRow[]> {
  const rows = await db
    .select({
      triggerId: trigger.id,
      workflowId: trigger.workflowId,
      organizationId: trigger.organizationId,
      config: trigger.config,
      workflowTimezone: workflow.timezone,
      projectTimezone: projectSettings.timezone,
    })
    .from(trigger)
    .innerJoin(workflow, eq(trigger.workflowId, workflow.id))
    .leftJoin(projectSettings, eq(projectSettings.organizationId, trigger.organizationId))
    .where(
      and(
        eq(trigger.organizationId, organizationId),
        eq(trigger.workflowId, workflowId),
        eq(trigger.type, "cron"),
        eq(workflow.active, true),
        isNotNull(workflow.publishedVersionId),
      ),
    );
  return rows.map(toSchedule);
}

/** The workflows of a project that have a cron trigger. A time zone change syncs each of them. */
export async function listCronWorkflowIds(db: Db, organizationId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ workflowId: trigger.workflowId })
    .from(trigger)
    .where(and(eq(trigger.organizationId, organizationId), eq(trigger.type, "cron")));
  return rows.map((r) => r.workflowId);
}

/** The project of a run. The resume page has a signed link and no session, so it starts here. */
export async function findRunOrganization(db: Db, runId: string): Promise<string | null> {
  const [row] = await db
    .select({ organizationId: run.organizationId })
    .from(run)
    .where(eq(run.id, runId))
    .limit(1);
  return row?.organizationId ?? null;
}

export type PollScheduleRow = {
  triggerId: string;
  workflowId: string;
  organizationId: string;
  nodeId: string;
  nodeType: string;
  intervalSeconds: number;
};

/** Poll interval in seconds when the node sets none. */
export const DEFAULT_POLL_INTERVAL_SECONDS = 300;
/** A shorter interval is raised to this. */
export const MIN_POLL_INTERVAL_SECONDS = 15;

function toPollSchedule(row: {
  triggerId: string;
  workflowId: string;
  organizationId: string;
  config: unknown;
}): PollScheduleRow {
  const config = row.config as { nodeId?: string; nodeType?: string; intervalSeconds?: unknown };
  const given = Number(config.intervalSeconds);
  const seconds = Number.isFinite(given) && given > 0 ? given : DEFAULT_POLL_INTERVAL_SECONDS;
  return {
    triggerId: row.triggerId,
    workflowId: row.workflowId,
    organizationId: row.organizationId,
    nodeId: config.nodeId ?? "",
    nodeType: config.nodeType ?? "",
    intervalSeconds: Math.max(MIN_POLL_INTERVAL_SECONDS, Math.floor(seconds)),
  };
}

/** Poll triggers of the active workflows that have a published version. Used at worker start. */
export async function listActivePollSchedules(db: Db): Promise<PollScheduleRow[]> {
  return listPollSchedulesWhere(db);
}

/** All active poll schedules of one project. Used when the project time zone changes. */
export async function listProjectPollSchedules(
  db: Db,
  organizationId: string,
): Promise<PollScheduleRow[]> {
  return listPollSchedulesWhere(db, eq(trigger.organizationId, organizationId));
}

async function listPollSchedulesWhere(
  db: Db,
  extra?: ReturnType<typeof eq>,
): Promise<PollScheduleRow[]> {
  const rows = await db
    .select({
      triggerId: trigger.id,
      workflowId: trigger.workflowId,
      organizationId: trigger.organizationId,
      config: trigger.config,
    })
    .from(trigger)
    .innerJoin(workflow, eq(trigger.workflowId, workflow.id))
    .where(
      and(
        extra,
        eq(trigger.type, "poll"),
        eq(workflow.active, true),
        isNotNull(workflow.publishedVersionId),
      ),
    );
  return rows.map(toPollSchedule);
}

export type ListenTriggerRow = {
  triggerId: string;
  workflowId: string;
  organizationId: string;
  versionId: string;
  nodeId: string;
};

/** Listen triggers of the active workflows that have a published version. The worker keeps them open. */
export async function listActiveListenTriggers(db: Db): Promise<ListenTriggerRow[]> {
  const rows = await db
    .select({
      triggerId: trigger.id,
      workflowId: trigger.workflowId,
      organizationId: trigger.organizationId,
      versionId: workflow.publishedVersionId,
      config: trigger.config,
    })
    .from(trigger)
    .innerJoin(workflow, eq(trigger.workflowId, workflow.id))
    .where(
      and(
        eq(trigger.type, "listen"),
        eq(workflow.active, true),
        isNotNull(workflow.publishedVersionId),
      ),
    );
  return rows.flatMap((row) =>
    row.versionId
      ? [
          {
            triggerId: row.triggerId,
            workflowId: row.workflowId,
            organizationId: row.organizationId,
            versionId: row.versionId,
            nodeId: (row.config as { nodeId?: string }).nodeId ?? "",
          },
        ]
      : [],
  );
}

/** The poll triggers one workflow needs now. Empty when it is not active or not published. */
export async function listWorkflowPollSchedules(
  db: Db,
  organizationId: string,
  workflowId: string,
): Promise<PollScheduleRow[]> {
  const rows = await db
    .select({
      triggerId: trigger.id,
      workflowId: trigger.workflowId,
      organizationId: trigger.organizationId,
      config: trigger.config,
    })
    .from(trigger)
    .innerJoin(workflow, eq(trigger.workflowId, workflow.id))
    .where(
      and(
        eq(trigger.organizationId, organizationId),
        eq(trigger.workflowId, workflowId),
        eq(trigger.type, "poll"),
        eq(workflow.active, true),
        isNotNull(workflow.publishedVersionId),
      ),
    );
  return rows.map(toPollSchedule);
}

/** Saves the language a user picked. The caller checks that the locale is supported. */
export async function setUserLocale(db: Db, userId: string, locale: string): Promise<void> {
  await db.update(user).set({ locale }).where(eq(user.id, userId));
}

/** The slug of a project, for a link to its pages. Null when the project does not exist. */
export async function projectSlugOf(db: Db, organizationId: string): Promise<string | null> {
  const [row] = await db
    .select({ slug: organization.slug })
    .from(organization)
    .where(eq(organization.id, organizationId))
    .limit(1);
  return row?.slug ?? null;
}
