// SPDX-License-Identifier: AGPL-3.0-only

import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import type { forOrganization } from "@zerodot/db";
import {
  type CodeLog,
  canonical,
  type Graph,
  GraphError,
  graphSchema,
  validateGraph,
} from "@zerodot/engine";
import type { WorkflowShare } from "@zerodot/server/api/service.server";
import { z } from "zod";

type OrgDb = Parameters<typeof forOrganization>[0];

import { asJson } from "../lib/json";
import { AI_OPEN_COOKIE, AI_WIDTH_COOKIE, SIDEBAR_HIDDEN_COOKIE } from "../lib/ui-cookies";

const slugInput = z.object({ projectSlug: z.string().min(1) });

/** Nodes and credential types that the server added at start-up (for example loaded node packages). */
export const getExtraCatalogFn = createServerFn({ method: "GET" }).handler(async () => {
  const { requireSession } = await import("./session.server");
  const { session } = await requireSession();
  if (!session) return { nodes: [], credentialTypes: [] };
  const { getServices } = await import("@zerodot/server/services.server");
  await getServices();
  const { addedCatalog, addedCredentialTypeCatalog } = await import("@zerodot/nodes");
  return { nodes: asJson(addedCatalog), credentialTypes: asJson(addedCredentialTypeCatalog) };
});

export const getHomeFn = createServerFn({ method: "GET" }).handler(async () => {
  const { requireSession, projectsFor } = await import("./session.server");
  const { session } = await requireSession();
  if (!session) return { signedIn: false as const };
  const projects = await projectsFor(session.user.id);
  return { signedIn: true as const, slug: projects[0]?.slug ?? null, projects };
});

export const getProjectFn = createServerFn({ method: "GET" })
  .validator(slugInput)
  .handler(async ({ data }) => {
    const { requireProject, projectsFor } = await import("./session.server");
    const ctx = await requireProject(data.projectSlug);
    if (!ctx) return null;
    const projects = await projectsFor(ctx.user.id);
    const { getCookie } = await import("@tanstack/react-start/server");
    const aiCookie = getCookie(AI_OPEN_COOKIE);
    const widthCookie = getCookie(AI_WIDTH_COOKIE);
    const hiddenCookie = getCookie(SIDEBAR_HIDDEN_COOKIE);
    const widthNum = widthCookie ? Number.parseInt(widthCookie, 10) : Number.NaN;
    return {
      user: { id: ctx.user.id, name: ctx.user.name, email: ctx.user.email },
      project: ctx.project,
      projects,
      // The saved AI panel state, so the server renders it. Null when there is no cookie yet.
      aiOpen: aiCookie === undefined ? null : aiCookie !== "0",
      // Panel width, clamped to the valid range. Null when there is no cookie yet.
      aiWidth: Number.isFinite(widthNum) ? Math.max(300, Math.min(760, widthNum)) : null,
      // Left sidebar hidden state. Null when there is no cookie yet.
      sidebarHidden: hiddenCookie === undefined ? null : hiddenCookie === "1",
    };
  });

export const listWorkflowsFn = createServerFn({ method: "GET" })
  .validator(slugInput)
  .handler(async ({ data }) => {
    const { requireProject } = await import("./session.server");
    const ctx = await requireProject(data.projectSlug);
    if (!ctx) throw new Error("Not found");
    const page = await (await orgScope(ctx)).workflows.list();
    return page.items.map((w) => ({
      id: w.id,
      name: w.name,
      active: w.active,
      published: w.publishedVersionId !== null,
      description: w.description,
      tags: w.tags,
    }));
  });

export const createWorkflowFn = createServerFn({ method: "POST" })
  .validator(slugInput.extend({ name: z.string().trim().min(1).max(120) }))
  .handler(async ({ data }) => {
    const { requireProject } = await import("./session.server");
    const ctx = await requireProject(data.projectSlug);
    if (!ctx) throw new Error("Not found");
    const row = await (await orgScope(ctx)).workflows.create({
      name: data.name,
    });
    return { id: row.id };
  });

/** An IANA time zone. The runtime must know it. */
const timezoneSchema = z.string().refine((zone) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}, "Unknown time zone");

const workflowInput = slugInput.extend({ workflowId: z.string().uuid() });

export const renameWorkflowFn = createServerFn({ method: "POST" })
  .validator(workflowInput.extend({ name: z.string().trim().min(1).max(120) }))
  .handler(async ({ data }) => {
    const { requireProject } = await import("./session.server");
    const ctx = await requireProject(data.projectSlug);
    if (!ctx) throw new Error("Not found");
    const row = await (await orgScope(ctx)).workflows.rename(data.workflowId, data.name);
    if (!row) throw new Error("Not found");
    return { name: row.name };
  });

export const setWorkflowTimezoneFn = createServerFn({ method: "POST" })
  .validator(workflowInput.extend({ timezone: timezoneSchema.nullable() }))
  .handler(async ({ data }) => {
    const ctx = await projectOrThrow(data.projectSlug);
    const row = await (await orgScope(ctx)).workflows.setTimezone(data.workflowId, data.timezone);
    if (!row) throw new Error("Not found");
    const { syncWorkflowSchedules } = await import("@zerodot/server/schedules.server");
    await syncWorkflowSchedules(ctx.project.organizationId, data.workflowId);
    return { timezone: row.timezone };
  });

export const updateWorkflowSettingsFn = createServerFn({ method: "POST" })
  .validator(
    workflowInput.extend({
      description: z.string().trim().max(500).nullable().optional(),
      tags: z
        .array(z.string().trim().min(1).max(32))
        .max(10)
        .transform((tags) => [...new Set(tags)])
        .optional(),
      timeoutSeconds: z.number().int().min(1).max(86_400).nullable().optional(),
      saveSuccessData: z.boolean().optional(),
      saveFailureData: z.boolean().optional(),
      errorWorkflowId: z.string().uuid().nullable().optional(),
      autoRetryMax: z.number().int().min(0).max(10).optional(),
      autoRetryBackoffMs: z.number().int().min(0).max(3_600_000).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const ctx = await projectOrThrow(data.projectSlug);
    const { projectSlug: _slug, workflowId, description, ...rest } = data;
    if (rest.errorWorkflowId) {
      if (rest.errorWorkflowId === workflowId) {
        throw new Error("A workflow cannot be its own error workflow");
      }
      const target = await (await orgScope(ctx)).workflows.get(rest.errorWorkflowId);
      if (!target) throw new Error("Error workflow not found");
    }
    const row = await (await orgScope(ctx)).workflows.updateSettings(workflowId, {
      ...rest,
      ...(description === undefined ? {} : { description: description || null }),
    });
    if (!row) throw new Error("Not found");
    return {
      description: row.description,
      tags: row.tags,
      timeoutSeconds: row.timeoutSeconds,
      saveSuccessData: row.saveSuccessData,
      saveFailureData: row.saveFailureData,
      errorWorkflowId: row.errorWorkflowId,
      autoRetryMax: row.autoRetryMax,
      autoRetryBackoffMs: row.autoRetryBackoffMs,
    };
  });

function checkedGraph(graph: Graph): Graph {
  try {
    validateGraph(graph);
  } catch (error) {
    if (error instanceof GraphError) throw new Error(error.message);
    throw error;
  }
  return graph;
}

// @zerodot/db loads on demand. A static import would put it in the browser bundle.
async function orgScope(ctx: { db: OrgDb; project: { organizationId: string } }) {
  const { forOrganization } = await import("@zerodot/db");
  return forOrganization(ctx.db, ctx.project.organizationId);
}

async function projectOrThrow(slug: string) {
  const { requireProject } = await import("./session.server");
  const ctx = await requireProject(slug);
  if (!ctx) throw new Error("Not found");
  return { ...ctx, scope: await orgScope(ctx) };
}

/** The shared service layer, with the signed-in user as the caller. */
async function serviceContext(slug: string) {
  const { requireProject, isAdmin } = await import("./session.server");
  const ctx = await requireProject(slug);
  if (!ctx) throw new Error("Not found");
  const [{ getApiServices }, { createContext }] = await Promise.all([
    import("@zerodot/server/api/app-services.server"),
    import("@zerodot/server/api/context.server"),
  ]);
  return createContext(await getApiServices(), {
    organizationId: ctx.project.organizationId,
    role: isAdmin(ctx.project.role) ? "admin" : "member",
    userId: ctx.user.id,
    apiKeyId: null,
  });
}

/** The browser gets a plain error with the message. */
async function plain<T>(work: Promise<T>): Promise<T> {
  const { ApiError } = await import("@zerodot/server/api/errors");
  try {
    return await work;
  } catch (error) {
    if (error instanceof ApiError) throw new Error(error.message);
    throw error;
  }
}

export const getWorkflowFn = createServerFn({ method: "GET" })
  .validator(workflowInput)
  .handler(async ({ data }) => {
    const ctx = await projectOrThrow(data.projectSlug);
    const wf = await (await orgScope(ctx)).workflows.get(data.workflowId);
    if (!wf) throw new Error("Not found");
    const { getServices } = await import("@zerodot/server/services.server");
    const { config } = await getServices();
    const publishedVersion = wf.publishedVersionId
      ? await (await orgScope(ctx)).workflows.getVersion(wf.publishedVersionId)
      : null;
    const triggers = (await (await orgScope(ctx)).workflows.triggers([wf.id])).map((t) => {
      const c = t.config as { nodeId?: string; token?: string; path?: string };
      const segment = c.path || c.token;
      return {
        nodeId: c.nodeId ?? "",
        type: t.type,
        url: t.type === "webhook" && segment ? `${config.ZERODOT_BASE_URL}/hooks/${segment}` : null,
      };
    });
    return {
      id: wf.id,
      name: wf.name,
      active: wf.active,
      published: wf.publishedVersionId !== null,
      publishedGraph: publishedVersion ? asJson(graphSchema.parse(publishedVersion.graph)) : null,
      timezone: wf.timezone,
      description: wf.description,
      tags: wf.tags,
      timeoutSeconds: wf.timeoutSeconds,
      saveSuccessData: wf.saveSuccessData,
      saveFailureData: wf.saveFailureData,
      errorWorkflowId: wf.errorWorkflowId,
      autoRetryMax: wf.autoRetryMax,
      autoRetryBackoffMs: wf.autoRetryBackoffMs,
      projectTimezone: (await (await orgScope(ctx)).settings.get()).timezone,
      draftGraph: asJson(graphSchema.parse(wf.draftGraph)),
      triggers,
    };
  });

/** The message of a save that would replace a draft that changed since the editor loaded it. */
export const DRAFT_CHANGED =
  "This workflow changed in another tab or through the API. Reload to get the new version. Your changes are not saved";

/**
 * True when the saved draft is still `base`, the draft JSON that the editor last loaded or saved.
 * Both sides parse the graph first, so the defaults are the same. The key order is not compared:
 * jsonb sorts the keys of a node config, and the editor keeps them in the order they were added.
 */
function draftIs(saved: unknown, base: string): boolean {
  const parsed = graphSchema.safeParse(saved);
  if (!parsed.success) return false;
  let raw: unknown;
  try {
    raw = JSON.parse(base);
  } catch {
    return false;
  }
  const loaded = graphSchema.safeParse(raw);
  return loaded.success && canonical(parsed.data) === canonical(loaded.data);
}

export const saveDraftFn = createServerFn({ method: "POST" })
  .validator(workflowInput.extend({ graph: graphSchema, base: z.string().optional() }))
  .handler(async ({ data }) => {
    const ctx = await projectOrThrow(data.projectSlug);
    const workflows = (await orgScope(ctx)).workflows;
    const graph = checkedGraph(data.graph);
    if (data.base === undefined) {
      const row = await workflows.saveDraft(data.workflowId, graph);
      if (!row) throw new Error("Not found");
      return { savedAt: row.updatedAt };
    }
    // A tab with an old draft must not replace a newer one.
    const current = await workflows.get(data.workflowId);
    if (!current) throw new Error("Not found");
    if (!draftIs(current.draftGraph, data.base)) throw new Error(DRAFT_CHANGED);
    const row = await workflows.saveDraft(data.workflowId, graph, {
      ifUpdatedAt: current.updatedAt,
    });
    if (!row) throw new Error(DRAFT_CHANGED);
    return { savedAt: row.updatedAt };
  });

/**
 * Set a credential on one node of the draft, after the user saved it from a link of the API.
 * The service layer checks the node, the credential type, and that the draft did not change.
 */
export const setNodeCredentialFn = createServerFn({ method: "POST" })
  .validator(workflowInput.extend({ nodeId: z.string().min(1), credentialId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const ctx = await serviceContext(data.projectSlug);
    const { setNodeCredential } = await import("@zerodot/server/api/service.server");
    return plain(setNodeCredential(ctx, data.workflowId, data.nodeId, data.credentialId));
  });

const testHookInput = workflowInput.extend({
  nodeId: z.string().min(1),
  /** The path and method of the Webhook node in the editor. They can be newer than the saved draft. */
  path: z.string().optional(),
  method: z.string().optional(),
  /** The response mode of the Webhook node. */
  mode: z.string().optional(),
  /** A trigger that registers its test address at a service (`webhookTest`): its type, credential, and config. */
  service: z
    .object({
      type: z.string().min(1),
      credentialId: z.string().min(1).nullable(),
      config: z.record(z.string(), z.unknown()),
    })
    .optional(),
});

/** The workflow must exist in this project. Returns the token of the trigger node and its owner. */
async function testHook(data: z.infer<typeof testHookInput>) {
  const ctx = await projectOrThrow(data.projectSlug);
  const scope = await orgScope(ctx);
  const wf = await scope.workflows.get(data.workflowId);
  if (!wf) throw new Error("Not found");
  const rows = await scope.workflows.triggers([wf.id]);
  const existing = rows
    .map((t) => t.config as { nodeId?: string; token?: string })
    .find((c) => c.nodeId === data.nodeId);
  const { tokenOf } = await import("@zerodot/server/test-webhook.server");
  return {
    token: await tokenOf(existing, data.workflowId, data.nodeId, data.path),
    owner: {
      organizationId: ctx.project.organizationId,
      workflowId: wf.id,
      nodeId: data.nodeId,
    },
  };
}

async function testHookToken(data: z.infer<typeof testHookInput>): Promise<string> {
  return (await testHook(data)).token;
}

/** A test run took the webhook of the account at the service. Give it back. */
async function restoreService(data: z.infer<typeof testHookInput>) {
  if (!data.service) return;
  const ctx = await serviceContext(data.projectSlug);
  const { productionWebhookUrl } = await import("@zerodot/server/test-webhook.server");
  const { restoreNodeAfterTest } = await import("@zerodot/server/api/service.server");
  await plain(
    restoreNodeAfterTest(ctx, {
      workflowId: data.workflowId,
      nodeId: data.nodeId,
      nodeType: data.service.type,
      credentialId: data.service.credentialId,
      config: data.service.config,
      productionUrl: await productionWebhookUrl(await testHookToken(data)),
    }),
  );
}

export const testWebhookUrlFn = createServerFn({ method: "GET" })
  .validator(testHookInput)
  .handler(async ({ data }) => {
    const { testWebhookUrl } = await import("@zerodot/server/test-webhook.server");
    return { url: await testWebhookUrl(await testHookToken(data)) };
  });

export const listenForTestEventFn = createServerFn({ method: "POST" })
  .validator(testHookInput)
  .handler(async ({ data }) => {
    const { claimTestHook, startListening, testWebhookUrl, TestHookInUseError } = await import(
      "@zerodot/server/test-webhook.server"
    );
    const { token, owner } = await testHook(data);
    // Claim first, so a path of another workflow does not move the webhook at the service.
    try {
      await claimTestHook(token, owner);
    } catch (error) {
      if (error instanceof TestHookInUseError) throw new Error(error.message);
      throw error;
    }
    if (data.service) {
      const ctx = await serviceContext(data.projectSlug);
      const { pointNodeAtTestUrl } = await import("@zerodot/server/api/service.server");
      await plain(
        pointNodeAtTestUrl(ctx, {
          workflowId: data.workflowId,
          nodeId: data.nodeId,
          nodeType: data.service.type,
          credentialId: data.service.credentialId,
          config: data.service.config,
          url: await testWebhookUrl(token),
        }),
      );
    }
    await startListening(
      token,
      owner,
      data.method ?? "POST",
      data.mode ?? "immediate",
      data.service && { type: data.service.type, config: data.service.config },
      { claim: false },
    );
    return { ok: true };
  });

export const stopListeningFn = createServerFn({ method: "POST" })
  .validator(testHookInput)
  .handler(async ({ data }) => {
    const { stopListening } = await import("@zerodot/server/test-webhook.server");
    const { token, owner } = await testHook(data);
    await stopListening(token, owner);
    await restoreService(data);
    return { ok: true };
  });

export const linkTestRunFn = createServerFn({ method: "POST" })
  .validator(testHookInput.extend({ runId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const { token, owner } = await testHook(data);
    const { linkRun } = await import("@zerodot/server/test-webhook.server");
    await linkRun(token, owner, data.runId);
    return { ok: true };
  });

export const takeTestEventFn = createServerFn({ method: "POST" })
  .validator(testHookInput)
  .handler(async ({ data }) => {
    const { takeEvent } = await import("@zerodot/server/test-webhook.server");
    const { token, owner } = await testHook(data);
    const event = await takeEvent(token, owner);
    if (event !== null) await restoreService(data);
    return { event: asJson(event) };
  });

export const publishFn = createServerFn({ method: "POST" })
  .validator(workflowInput.extend({ graph: graphSchema, base: z.string().optional() }))
  .handler(async ({ data }) => {
    const ctx = await serviceContext(data.projectSlug);
    if (data.base !== undefined) {
      const current = await ctx.scope.workflows.get(data.workflowId);
      if (current && !draftIs(current.draftGraph, data.base)) throw new Error(DRAFT_CHANGED);
    }
    const { publishWorkflow } = await import("@zerodot/server/api/service.server");
    const version = await plain(
      publishWorkflow(ctx, data.workflowId, { graph: data.graph, nodes: false }),
    );
    return { version: version.version };
  });

export const setActiveFn = createServerFn({ method: "POST" })
  .validator(workflowInput.extend({ active: z.boolean() }))
  .handler(async ({ data }) => {
    const ctx = await serviceContext(data.projectSlug);
    const { setWorkflowActive } = await import("@zerodot/server/api/service.server");
    return plain(setWorkflowActive(ctx, data.workflowId, data.active));
  });

export const duplicateWorkflowFn = createServerFn({ method: "POST" })
  .validator(workflowInput.extend({ name: z.string().trim().min(1).max(120) }))
  .handler(async ({ data }) => {
    const ctx = await serviceContext(data.projectSlug);
    const { exportWorkflow, importWorkflow } = await import("@zerodot/server/api/service.server");
    const file = await plain(exportWorkflow(ctx, data.workflowId));
    return plain(importWorkflow(ctx, file, data.name));
  });

export const deleteWorkflowFn = createServerFn({ method: "POST" })
  .validator(workflowInput)
  .handler(async ({ data }) => {
    const ctx = await serviceContext(data.projectSlug);
    const { deleteWorkflow } = await import("@zerodot/server/api/service.server");
    return plain(deleteWorkflow(ctx, data.workflowId));
  });

const moveInput = slugInput.extend({
  targetSlug: z.string().min(1),
  workflowIds: z.array(z.string().uuid()).min(1).max(500),
});

/** The user and both projects of a move. The user must be a member of both. */
async function moveContext(data: z.infer<typeof moveInput>) {
  const { requireProject, projectsFor } = await import("./session.server");
  const ctx = await requireProject(data.projectSlug);
  if (!ctx) throw new Error("Not found");
  const target = (await projectsFor(ctx.user.id)).find((p) => p.slug === data.targetSlug);
  if (!target) throw new Error("Not found");
  return {
    ctx,
    target,
    input: {
      userId: ctx.user.id,
      sourceOrganizationId: ctx.project.organizationId,
      targetOrganizationId: target.organizationId,
      workflowIds: data.workflowIds,
    },
  };
}

/** A move error that the user can fix gets its message in the browser. */
async function moveErrors<T>(work: Promise<T>): Promise<T> {
  const { MoveError } = await import("@zerodot/db");
  try {
    return await work;
  } catch (error) {
    if (error instanceof MoveError) throw new Error(error.message);
    throw error;
  }
}

/** What the target project lacks for the workflows that move. Changes nothing. */
export const previewMoveFn = createServerFn({ method: "POST" })
  .validator(moveInput)
  .handler(async ({ data }) => {
    const { ctx, input } = await moveContext(data);
    const { previewWorkflowMove } = await import("@zerodot/db");
    return moveErrors(previewWorkflowMove(ctx.db, input));
  });

/**
 * Moves workflows to another project. Active workflows are turned off first, so their schedulers
 * and external webhooks stop. Then one transaction moves the rows.
 */
export const moveWorkflowsFn = createServerFn({ method: "POST" })
  .validator(moveInput)
  .handler(async ({ data }) => {
    const { ctx, target, input } = await moveContext(data);
    const { previewWorkflowMove, moveWorkflows } = await import("@zerodot/db");
    // The preview checks the user and the ids. Nothing is turned off when a check fails.
    const preview = await moveErrors(previewWorkflowMove(ctx.db, input));
    const service = await serviceContext(data.projectSlug);
    const { setWorkflowActive } = await import("@zerodot/server/api/service.server");
    const wasActive = preview.workflows.filter((p) => p.active);
    for (const w of wasActive) await plain(setWorkflowActive(service, w.workflowId, false));
    let moved: string[];
    try {
      ({ moved } = await moveErrors(moveWorkflows(ctx.db, input)));
    } catch (error) {
      if (wasActive.length === 0) throw error;
      const reason = error instanceof Error ? error.message : "The move failed";
      throw new Error(
        `${wasActive.length} active workflows were turned off. They were not moved. ${reason}`,
      );
    }
    return {
      moved,
      target: { slug: target.slug, name: target.name },
      wasActive: wasActive.length,
    };
  });

/** What the target project lacks for the workflows that copy. Changes nothing. */
export const previewCopyFn = createServerFn({ method: "POST" })
  .validator(moveInput)
  .handler(async ({ data }) => {
    const { ctx, input } = await moveContext(data);
    const { previewWorkflowCopy } = await import("@zerodot/db");
    return copyErrors(previewWorkflowCopy(ctx.db, input));
  });

/**
 * Copies workflows to another project. One transaction copies the rows. The copied workflows are off.
 */
export const copyWorkflowsFn = createServerFn({ method: "POST" })
  .validator(moveInput)
  .handler(async ({ data }) => {
    const { ctx, target, input } = await moveContext(data);
    const { previewWorkflowCopy, copyWorkflows } = await import("@zerodot/db");
    await copyErrors(previewWorkflowCopy(ctx.db, input));
    const { copied } = await copyErrors(copyWorkflows(ctx.db, input));
    return {
      copied,
      target: { slug: target.slug, name: target.name },
    };
  });

/** A copy error that the user can fix gets its message in the browser. */
async function copyErrors<T>(work: Promise<T>): Promise<T> {
  const { CopyError } = await import("@zerodot/db");
  try {
    return await work;
  } catch (error) {
    if (error instanceof CopyError) throw new Error(error.message);
    throw error;
  }
}

const testTargetInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("to"), nodeId: z.string().min(1) }),
  z.object({
    kind: z.literal("only"),
    nodeId: z.string().min(1),
    input: z.unknown(),
    outputs: z.record(z.string(), z.object({ port: z.string(), data: z.unknown() })),
  }),
]);

export const exportWorkflowFn = createServerFn({ method: "GET" })
  .validator(workflowInput)
  .handler(async ({ data }) => {
    const ctx = await serviceContext(data.projectSlug);
    const { exportWorkflow } = await import("@zerodot/server/api/service.server");
    return asJson(await plain(exportWorkflow(ctx, data.workflowId)));
  });

export const importWorkflowFn = createServerFn({ method: "POST" })
  .validator(slugInput.extend({ file: z.unknown() }))
  .handler(async ({ data }) => {
    const ctx = await serviceContext(data.projectSlug);
    const { importWorkflow } = await import("@zerodot/server/api/service.server");
    return plain(importWorkflow(ctx, data.file));
  });

/**
 * What an import would do. It also lists the node packages that give the node types this
 * instance does not have, so a person can install them first.
 */
export const previewImportFn = createServerFn({ method: "POST" })
  .validator(slugInput.extend({ file: z.unknown() }))
  .handler(async ({ data }) => {
    const ctx = await serviceContext(data.projectSlug);
    // Load the node packages before the check, so an installed node is not reported missing.
    const { getServices } = await import("@zerodot/server/services.server");
    await getServices();
    const { previewImport } = await import("@zerodot/server/api/service.server");
    const preview = await plain(previewImport(ctx, data.file));
    if (preview.missingNodeTypes.length === 0) return { ...preview, needed: null };
    const { packagesForNodeTypes } = await nodePackageServer();
    return {
      ...preview,
      needed: await packagesForNodeTypes(await adminHeaders(), preview.missingNodeTypes),
    };
  });

/** A share link with its times as text. */
const shareView = (share: WorkflowShare) => ({
  ...share,
  createdAt: share.createdAt.toISOString(),
  updatedAt: share.updatedAt.toISOString(),
  usedAt: share.usedAt?.toISOString() ?? null,
});

const shareInput = z.object({
  label: z.string().trim().max(120).nullable().optional(),
  password: z.string().min(8).max(200).nullable().optional(),
  singleUse: z.boolean().optional(),
});

const shareTokenInput = slugInput.extend({ token: z.string().min(1).max(64) });

export const listWorkflowSharesFn = createServerFn({ method: "GET" })
  .validator(workflowInput)
  .handler(async ({ data }) => {
    const ctx = await serviceContext(data.projectSlug);
    const { listWorkflowShares } = await import("@zerodot/server/api/service.server");
    return (await plain(listWorkflowShares(ctx, data.workflowId))).map(shareView);
  });

/** Makes a new share link with a copy of the saved draft. */
export const createWorkflowShareFn = createServerFn({ method: "POST" })
  .validator(workflowInput.extend(shareInput.shape))
  .handler(async ({ data }) => {
    const ctx = await serviceContext(data.projectSlug);
    const { createWorkflowShare } = await import("@zerodot/server/api/service.server");
    const { label, password, singleUse } = data;
    return shareView(
      await plain(createWorkflowShare(ctx, data.workflowId, { label, password, singleUse })),
    );
  });

/** Changes a share link. With `refresh`, it gets a copy of the current draft. */
export const updateWorkflowShareFn = createServerFn({ method: "POST" })
  .validator(shareTokenInput.extend({ ...shareInput.shape, refresh: z.boolean().optional() }))
  .handler(async ({ data }) => {
    const ctx = await serviceContext(data.projectSlug);
    const { updateWorkflowShare } = await import("@zerodot/server/api/service.server");
    const { label, password, singleUse, refresh } = data;
    return shareView(
      await plain(updateWorkflowShare(ctx, data.token, { label, password, singleUse, refresh })),
    );
  });

export const deleteWorkflowShareFn = createServerFn({ method: "POST" })
  .validator(shareTokenInput)
  .handler(async ({ data }) => {
    const ctx = await serviceContext(data.projectSlug);
    const { deleteWorkflowShare } = await import("@zerodot/server/api/service.server");
    return plain(deleteWorkflowShare(ctx, data.token));
  });

export const startTestRunFn = createServerFn({ method: "POST" })
  .validator(
    workflowInput.extend({
      graph: graphSchema,
      input: z.unknown(),
      target: testTargetInput.optional(),
    }),
  )
  .handler(async ({ data }) => {
    const ctx = await serviceContext(data.projectSlug);
    const { startTestRun } = await import("@zerodot/server/api/service.server");
    const run = await plain(
      startTestRun(ctx, data.workflowId, {
        graph: data.graph,
        input: data.input,
        nodes: false,
        target: data.target,
      }),
    );
    return { runId: run.id };
  });

export const listRunsFn = createServerFn({ method: "GET" })
  .validator(
    slugInput.extend({
      workflowId: z.string().uuid().optional(),
      status: z
        .enum(["queued", "running", "waiting", "succeeded", "failed", "cancelled"])
        .optional(),
      triggerType: z.string().optional(),
      mode: z.enum(["production", "test"]).optional(),
      cursor: z.string().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const ctx = await projectOrThrow(data.projectSlug);
    const page = await ctx.scope.runs.list({
      workflowId: data.workflowId,
      status: data.status,
      triggerType: data.triggerType,
      mode: data.mode,
      cursor: data.cursor,
    });
    const orgWorkflows = (await orgScope(ctx)).workflows;
    const versionIds = [...new Set(page.items.flatMap((r) => (r.versionId ? [r.versionId] : [])))];
    const versions = new Map(
      (await orgWorkflows.getVersions(versionIds)).map((v) => [v.id, v] as const),
    );
    /** The name of the trigger node of a run, so a run of an app trigger does not show as "webhook". */
    const triggerNameOf = (r: (typeof page.items)[number]): string | null => {
      const graphJson = r.versionId ? versions.get(r.versionId)?.graph : r.graphSnapshot;
      const parsed = graphSchema.safeParse(graphJson);
      if (!parsed.success) return null;
      return parsed.data.nodes.find((n) => n.id === r.triggerNodeId)?.name ?? null;
    };
    return {
      nextCursor: page.nextCursor,
      items: page.items.map((r) => ({
        triggerName: triggerNameOf(r),
        id: r.id,
        workflowId: r.workflowId,
        workflowName: r.workflowName,
        mode: r.mode,
        status: r.status,
        triggerType: r.triggerType,
        createdAt: r.createdAt,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
      })),
    };
  });

export const getRunFn = createServerFn({ method: "GET" })
  .validator(slugInput.extend({ runId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const ctx = await projectOrThrow(data.projectSlug);
    const run = await ctx.scope.runs.get(data.runId);
    if (!run) throw new Error("Not found");
    const org = await orgScope(ctx);
    const [wf, results, version, settings] = await Promise.all([
      org.workflows.get(run.workflowId),
      ctx.scope.runs.results(run.id),
      run.versionId ? org.workflows.getVersion(run.versionId) : null,
      org.settings.get(),
    ]);
    const graph = graphSchema.parse(version?.graph ?? run.graphSnapshot);
    return {
      run: {
        id: run.id,
        workflowId: run.workflowId,
        workflowName: wf?.name ?? "",
        // A Schedule node without its own time zone uses this one.
        timezone: wf?.timezone || settings.timezone || "UTC",
        mode: run.mode,
        status: run.status,
        triggerType: run.triggerType,
        triggerName: graph.nodes.find((n) => n.id === run.triggerNodeId)?.name ?? null,
        triggerInput: asJson(run.triggerInput),
        error: run.error as { message: string; nodeId?: string } | null,
        createdAt: run.createdAt,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
      },
      nodes: graph.nodes.map((n) => ({ id: n.id, name: n.name, type: n.type })),
      graph: asJson(graph),
      results: results.map((r) => ({
        nodeId: r.nodeId,
        attempt: r.attempt,
        status: r.status,
        port: r.port,
        input: asJson(r.input),
        output: asJson(r.output),
        error: r.error as { message: string; path?: string } | null,
        logs: (r.logs ?? []) as CodeLog[],
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
      })),
    };
  });

export const retryRunFn = createServerFn({ method: "POST" })
  .validator(slugInput.extend({ runId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const ctx = await serviceContext(data.projectSlug);
    const { retryRun } = await import("@zerodot/server/api/service.server");
    const run = await plain(retryRun(ctx, data.runId));
    return { runId: run.id };
  });

export const cancelTestRunFn = createServerFn({ method: "POST" })
  .validator(slugInput.extend({ runId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const ctx = await serviceContext(data.projectSlug);
    const { cancelTestRun } = await import("@zerodot/server/api/service.server");
    const run = await plain(cancelTestRun(ctx, data.runId));
    return { status: run.status };
  });

/** Published versions of a workflow, newest first. */
export const listVersionsFn = createServerFn({ method: "GET" })
  .validator(workflowInput)
  .handler(async ({ data }) => {
    const ctx = await projectOrThrow(data.projectSlug);
    const wf = await ctx.scope.workflows.get(data.workflowId);
    if (!wf) throw new Error("Not found");
    const page = await ctx.scope.workflows.listVersions(wf.id, { limit: 100 });
    return page.items.map((v) => ({
      version: v.version,
      createdAt: v.createdAt,
      published: v.id === wf.publishedVersionId,
    }));
  });

/** One version, and what restoring it changes in the draft. */
export const getVersionFn = createServerFn({ method: "GET" })
  .validator(workflowInput.extend({ version: z.number().int().min(1) }))
  .handler(async ({ data }) => {
    const ctx = await projectOrThrow(data.projectSlug);
    const wf = await ctx.scope.workflows.get(data.workflowId);
    const row = wf ? await ctx.scope.workflows.versionByNumber(wf.id, data.version) : null;
    if (!wf || !row) throw new Error("Not found");
    const { diffGraphs } = await import("@zerodot/engine");
    const draft = graphSchema.parse(wf.draftGraph);
    const graph = graphSchema.parse(row.graph);
    return {
      version: row.version,
      nodeCount: graph.nodes.length,
      // Enough of the graph to draw a small map of it.
      nodes: graph.nodes.map((n) => ({
        id: n.id,
        name: n.name,
        type: n.type,
        x: n.position.x,
        y: n.position.y,
      })),
      edges: graph.edges.map((e) => ({ from: e.from, to: e.to })),
      // From the draft to the version: what the draft gets when you restore.
      diff: diffGraphs(draft, graph),
    };
  });

export const restoreVersionFn = createServerFn({ method: "POST" })
  .validator(workflowInput.extend({ version: z.number().int().min(1) }))
  .handler(async ({ data }) => {
    const ctx = await serviceContext(data.projectSlug);
    const { restoreVersion } = await import("@zerodot/server/api/service.server");
    const row = await plain(restoreVersion(ctx, data.workflowId, data.version));
    return { draftGraph: asJson(graphSchema.parse(row.draftGraph)) };
  });

// ---- System page (instance admin) ----

const queueNameSchema = z.enum(["runs", "system"]);
const queueInput = z.object({ queue: queueNameSchema });
const jobInput = queueInput.extend({ jobId: z.string().min(1).max(200) });

/** The request headers. The admin functions in @zerodot/server check the session from them. */
const adminHeaders = createServerOnlyFn(async () => {
  const { getRequestHeaders } = await import("@tanstack/react-start/server");
  return getRequestHeaders();
});

const adminServer = createServerOnlyFn(() => import("@zerodot/server/admin.server"));

/** True for an instance admin. Safe for any signed-in user. Used to show the System link. */
export const getIsInstanceAdmin = createServerFn({ method: "GET" }).handler(async () => {
  const { requireSession } = await import("./session.server");
  const { session } = await requireSession();
  if (!session) return false;
  const { isInstanceAdmin } = await adminServer();
  return isInstanceAdmin({ id: session.user.id, email: session.user.email });
});

const updateServer = createServerOnlyFn(() => import("@zerodot/server/update-check.server"));

/** The releases newer than this one, newest first. Only an instance admin gets an answer. */
export const getUpdateFn = createServerFn({ method: "GET" })
  .validator(z.object({ current: z.string().max(40) }))
  .handler(async ({ data }) => {
    const { requireSession } = await import("./session.server");
    const { session } = await requireSession();
    if (!session) return { releases: [] };
    const { isInstanceAdmin } = await adminServer();
    if (!(await isInstanceAdmin({ id: session.user.id, email: session.user.email }))) {
      return { releases: [] };
    }
    const { checkForUpdate } = await updateServer();
    return { releases: await checkForUpdate(data.current) };
  });

export const getAdminOverview = createServerFn({ method: "GET" }).handler(async () => {
  const { adminOverview } = await adminServer();
  return asJson(await adminOverview(await adminHeaders()));
});

export const getAdminJobs = createServerFn({ method: "GET" })
  .validator(
    queueInput.extend({
      state: z.enum(["waiting", "active", "delayed", "prioritized", "failed", "completed"]),
      limit: z.number().int().min(1).max(200).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { listQueueJobs } = await adminServer();
    return listQueueJobs(await adminHeaders(), data);
  });

export const adminCancelRun = createServerFn({ method: "POST" })
  .validator(z.object({ runId: z.string().min(1).max(100) }))
  .handler(async ({ data }) => {
    const { cancelRun } = await adminServer();
    return cancelRun(await adminHeaders(), data.runId);
  });

export const adminRetryJob = createServerFn({ method: "POST" })
  .validator(jobInput)
  .handler(async ({ data }) => {
    const { retryJob } = await adminServer();
    return retryJob(await adminHeaders(), data);
  });

export const adminRemoveJob = createServerFn({ method: "POST" })
  .validator(jobInput)
  .handler(async ({ data }) => {
    const { removeJob } = await adminServer();
    return removeJob(await adminHeaders(), data);
  });

export const adminCleanQueue = createServerFn({ method: "POST" })
  .validator(
    queueInput.extend({
      state: z.enum(["completed", "failed", "delayed", "waiting", "prioritized"]),
      olderThanMs: z.number().int().min(0),
    }),
  )
  .handler(async ({ data }) => {
    const { cleanQueue } = await adminServer();
    return cleanQueue(await adminHeaders(), data);
  });

export const adminPromoteJob = createServerFn({ method: "POST" })
  .validator(jobInput)
  .handler(async ({ data }) => {
    const { promoteDelayedJob } = await adminServer();
    return promoteDelayedJob(await adminHeaders(), data);
  });

export const adminPauseQueue = createServerFn({ method: "POST" })
  .validator(queueInput)
  .handler(async ({ data }) => {
    const { pauseQueue } = await adminServer();
    return pauseQueue(await adminHeaders(), data);
  });

export const adminResumeQueue = createServerFn({ method: "POST" })
  .validator(queueInput)
  .handler(async ({ data }) => {
    const { resumeQueue } = await adminServer();
    return resumeQueue(await adminHeaders(), data);
  });

/** True when anyone can create an account. Public. The sign-in page uses it to show the sign-up link. */
export const getSignupOpenFn = createServerFn({ method: "GET" }).handler(async () => {
  const { getServices } = await import("@zerodot/server/services.server");
  const { config, db } = await getServices();
  const { getSignupDisabled, hasEmailWithoutAccount } = await import("@zerodot/db");
  if (!config.ZERODOT_SIGNUP_DISABLED && !(await getSignupDisabled(db))) return true;
  // Signup is off, but an admin email has no account yet: show the link so the admin can sign up.
  const { adminConfig } = await import("@zerodot/server/admin-config");
  return hasEmailWithoutAccount(db, adminConfig().emails);
});

export const getAdminSignup = createServerFn({ method: "GET" }).handler(async () => {
  const { getSignupSetting } = await adminServer();
  return getSignupSetting(await adminHeaders());
});

export const adminSetSignup = createServerFn({ method: "POST" })
  .validator(z.object({ disabled: z.boolean() }))
  .handler(async ({ data }) => {
    const { updateSignupSetting } = await adminServer();
    return updateSignupSetting(await adminHeaders(), data);
  });

const adminAiProviderIdSchema = z.enum(["openai", "anthropic", "google", "openai-compatible"]);

export const getAdminAiProvidersFn = createServerFn({ method: "GET" }).handler(async () => {
  const { getAiProvidersSetting } = await adminServer();
  return getAiProvidersSetting(await adminHeaders());
});

export const adminSetAiProviderFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      provider: adminAiProviderIdSchema,
      enabled: z.boolean(),
      apiKey: z.string().max(1000).optional(),
      baseUrl: z.string().max(500).optional(),
      label: z.string().max(80).optional(),
      models: z.array(z.string().max(120)).max(50).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { setAiProviderSetting } = await adminServer();
    return setAiProviderSetting(await adminHeaders(), data);
  });

export const adminRemoveAiProviderFn = createServerFn({ method: "POST" })
  .validator(z.object({ provider: adminAiProviderIdSchema }))
  .handler(async ({ data }) => {
    const { removeAiProviderSetting } = await adminServer();
    return removeAiProviderSetting(await adminHeaders(), data.provider);
  });

// ---- Node packages ----

const nodePackageServer = createServerOnlyFn(() => import("@zerodot/server/node-packages.server"));

const packageNameInput = z.object({ name: z.string().min(1).max(214) });

/** Installed and available packages, for the System page. Instance admins only. */
export const getNodePackagesFn = createServerFn({ method: "GET" }).handler(async () => {
  const { nodePackagesOverview } = await nodePackageServer();
  return nodePackagesOverview(await adminHeaders());
});

/** Reads the catalog again, without the cache. Instance admins only. */
export const refreshNodePackagesFn = createServerFn({ method: "POST" }).handler(async () => {
  const { refreshNodePackages } = await nodePackageServer();
  return refreshNodePackages(await adminHeaders());
});

/** Packages that give credential types this instance does not have. Any signed-in person. */
export const credentialPackagesFn = createServerFn({ method: "POST" })
  .validator(z.object({ types: z.array(z.string().min(1).max(200)).min(1).max(100) }))
  .handler(async ({ data }) => {
    const { packagesForCredentialTypes } = await nodePackageServer();
    return packagesForCredentialTypes(await adminHeaders(), data.types);
  });

/**
 * Packages that give node types this instance does not have, from the catalog and the community
 * registries. For a workflow pasted on the canvas. Any signed-in person.
 */
export const nodeTypePackagesFn = createServerFn({ method: "POST" })
  .validator(z.object({ types: z.array(z.string().min(1).max(200)).min(1).max(100) }))
  .handler(async ({ data }) => {
    const { packagesForNodeTypes } = await nodePackageServer();
    return packagesForNodeTypes(await adminHeaders(), data.types);
  });

/**
 * The nodes of the catalog and the community registries, installed or not. A workflow pasted from
 * another tool is matched against them. Any signed-in person.
 */
export const catalogNodesFn = createServerFn({ method: "GET" }).handler(async () => {
  const { requireSession } = await import("./session.server");
  const { session } = await requireSession();
  if (!session) throw new Error("Sign in first");
  const { getServices } = await import("@zerodot/server/services.server");
  const { catalogNodes } = await import("@zerodot/server/node-lookup.server");
  return catalogNodes((await getServices()).db);
});

/** Packages that are not installed, for the Add node list. Any signed-in person. */
export const getAvailableNodePackagesFn = createServerFn({ method: "GET" }).handler(async () => {
  const { availableNodePackages } = await nodePackageServer();
  return availableNodePackages(await adminHeaders());
});

const installNodePackageInput = z.object({
  name: z.string().min(1).max(214),
  /** The community registry of the package. None for an official package. */
  registry: z.string().min(1).max(2048).optional(),
  /** The version that the admin saw and accepted. */
  version: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .optional(),
  acceptRisk: z.boolean().optional(),
});

export const installNodePackageFn = createServerFn({ method: "POST" })
  .validator(installNodePackageInput)
  .handler(async ({ data }) => {
    const { installNodePackage } = await nodePackageServer();
    return installNodePackage(await adminHeaders(), data);
  });

const updateNodePackageInput = z.object({
  name: z.string().min(1).max(214),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  acceptRisk: z.boolean().optional(),
});

/** The versions of an installed package that one can switch to. Instance admins only. */
export const getNodePackageVersionsFn = createServerFn({ method: "GET" })
  .validator(packageNameInput)
  .handler(async ({ data }) => {
    const { nodePackageVersions } = await nodePackageServer();
    return nodePackageVersions(await adminHeaders(), data);
  });

/** Moves an installed package to another version, up or down. Needs no restart. */
export const updateNodePackageFn = createServerFn({ method: "POST" })
  .validator(updateNodePackageInput)
  .handler(async ({ data }) => {
    const { updateNodePackage } = await nodePackageServer();
    return updateNodePackage(await adminHeaders(), data);
  });

export const uninstallNodePackageFn = createServerFn({ method: "POST" })
  .validator(packageNameInput)
  .handler(async ({ data }) => {
    const { uninstallNodePackage } = await nodePackageServer();
    return uninstallNodePackage(await adminHeaders(), data);
  });

/** Adds a community registry of node packages. Instance admins only, after they accept the risk. */
export const addNodeRegistryFn = createServerFn({ method: "POST" })
  .validator(z.object({ url: z.string().min(1).max(2048), acceptRisk: z.boolean() }))
  .handler(async ({ data }) => {
    const { addNodeRegistry } = await nodePackageServer();
    return addNodeRegistry(await adminHeaders(), data);
  });

export const removeNodeRegistryFn = createServerFn({ method: "POST" })
  .validator(z.object({ url: z.string().min(1).max(2048) }))
  .handler(async ({ data }) => {
    const { removeNodeRegistry } = await nodePackageServer();
    return removeNodeRegistry(await adminHeaders(), data);
  });
