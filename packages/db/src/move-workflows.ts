// SPDX-License-Identifier: AGPL-3.0-only
import { type Graph, graphSchema, variableKeysUsed } from "@zerodot/engine";
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "./client";
import {
  credential,
  dataTable,
  errorStats,
  member,
  nodeStats,
  run,
  runStats,
  trigger,
  variable,
  workflow,
  workflowShare,
  workflowVersion,
} from "./schema";

/** Roles that may move workflows. `owner`, `admin` and `member` can edit workflows. */
const MOVE_ROLES = ["owner", "admin", "member"];

export type MoveErrorCode = "forbidden" | "not_found" | "same_project" | "busy" | "empty";

export class MoveError extends Error {
  constructor(
    readonly code: MoveErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "MoveError";
  }
}

export type MoveInput = {
  userId: string;
  sourceOrganizationId: string;
  targetOrganizationId: string;
  workflowIds: string[];
};

/** What the target project does not have, for one workflow. */
export type MoveWarning = {
  workflowId: string;
  name: string;
  /** Names of nodes that use a credential that the target project does not have. */
  missingCredentials: string[];
  /** Variable keys that the target project does not have. */
  missingVariables: string[];
  /** Names of nodes that use a data table that the target project does not have. */
  missingTables: string[];
  /** Names of Execute Workflow nodes that call a workflow that does not move. */
  externalCalls: string[];
  /** The error workflow stays in this project. The moved workflow loses it. */
  lostErrorWorkflow: string | null;
  /** The workflow is on now. A move turns it off. */
  active: boolean;
};

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Reader = Db | Tx;

const canMove = (role: string) => role.split(",").some((r) => MOVE_ROLES.includes(r.trim()));

/** Throws unless the user can edit workflows in both projects and all ids are in the source. */
async function check(db: Reader, input: MoveInput, lock: boolean) {
  const ids = [...new Set(input.workflowIds)];
  if (ids.length === 0) throw new MoveError("empty", "Select at least one workflow");
  if (input.sourceOrganizationId === input.targetOrganizationId) {
    throw new MoveError("same_project", "Pick another project");
  }
  const memberships = await db
    .select({ organizationId: member.organizationId, role: member.role })
    .from(member)
    .where(
      and(
        eq(member.userId, input.userId),
        inArray(member.organizationId, [input.sourceOrganizationId, input.targetOrganizationId]),
      ),
    );
  for (const orgId of [input.sourceOrganizationId, input.targetOrganizationId]) {
    const row = memberships.find((m) => m.organizationId === orgId);
    if (!row || !canMove(row.role)) {
      throw new MoveError("forbidden", "You cannot move workflows in this project");
    }
  }
  const query = db
    .select()
    .from(workflow)
    .where(and(inArray(workflow.id, ids), eq(workflow.organizationId, input.sourceOrganizationId)));
  const rows = lock ? await query.for("update") : await query;
  if (rows.length !== ids.length) throw new MoveError("not_found", "Workflow not found");
  return { ids, rows };
}

function graphOf(value: unknown): Graph | null {
  const parsed = graphSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export type MovePreview = {
  workflows: MoveWarning[];
  /** Workflows that stay and use a moved workflow as error workflow. They lose it. */
  losingErrorWorkflow: string[];
};

/** What each workflow needs that the target project does not have. Does not change data. */
export async function previewWorkflowMove(db: Db, input: MoveInput): Promise<MovePreview> {
  const { ids, rows } = await check(db, input, false);
  const movedSet = new Set(ids);
  const [credentials, variables, tables, staying, versions] = await Promise.all([
    db
      .select({ id: credential.id })
      .from(credential)
      .where(eq(credential.organizationId, input.targetOrganizationId)),
    db
      .select({ key: variable.key })
      .from(variable)
      .where(eq(variable.organizationId, input.targetOrganizationId)),
    db
      .select({ id: dataTable.id, name: dataTable.name })
      .from(dataTable)
      .where(eq(dataTable.organizationId, input.targetOrganizationId)),
    db
      .select({ id: workflow.id, name: workflow.name, errorWorkflowId: workflow.errorWorkflowId })
      .from(workflow)
      .where(eq(workflow.organizationId, input.sourceOrganizationId)),
    db
      .select({ id: workflowVersion.id, graph: workflowVersion.graph })
      .from(workflowVersion)
      .where(
        inArray(
          workflowVersion.id,
          rows.flatMap((w) => (w.publishedVersionId ? [w.publishedVersionId] : [])),
        ),
      ),
  ]);
  const haveCredentials = new Set(credentials.map((c) => c.id));
  const haveVariables = new Set(variables.map((v) => v.key));
  const haveTables = new Set(tables.flatMap((t) => [t.id, t.name]));
  const names = new Map(staying.map((w) => [w.id, w.name]));
  const published = new Map(versions.map((v) => [v.id, v.graph]));
  const losingErrorWorkflow = staying
    .filter((w) => !movedSet.has(w.id) && w.errorWorkflowId && movedSet.has(w.errorWorkflowId))
    .map((w) => w.name)
    .sort();
  const workflowsOut = ids.flatMap((id) => {
    const wf = rows.find((w) => w.id === id);
    if (!wf) return [];
    const graphs = [
      graphOf(wf.draftGraph),
      graphOf(wf.publishedVersionId ? published.get(wf.publishedVersionId) : null),
    ].filter((g): g is Graph => g !== null);
    const missingCredentials = new Set<string>();
    const missingVariables = new Set<string>();
    const missingTables = new Set<string>();
    const externalCalls = new Set<string>();
    for (const graph of graphs) {
      for (const node of graph.nodes) {
        if (node.credentialId && !haveCredentials.has(node.credentialId)) {
          missingCredentials.add(node.name);
        }
        const config = node.config as Record<string, unknown>;
        if (node.type.startsWith("table.") && typeof config.table === "string") {
          if (config.table !== "" && !haveTables.has(config.table)) missingTables.add(node.name);
        }
        if (node.type === "flow.execute_workflow" && typeof config.workflowId === "string") {
          if (config.workflowId !== "" && !movedSet.has(config.workflowId)) {
            externalCalls.add(node.name);
          }
        }
      }
      for (const key of variableKeysUsed(graph)) {
        if (!haveVariables.has(key)) missingVariables.add(key);
      }
    }
    return [
      {
        workflowId: id,
        name: wf.name,
        missingCredentials: [...missingCredentials].sort(),
        missingVariables: [...missingVariables].sort(),
        missingTables: [...missingTables].sort(),
        externalCalls: [...externalCalls].sort(),
        lostErrorWorkflow:
          wf.errorWorkflowId && !movedSet.has(wf.errorWorkflowId)
            ? (names.get(wf.errorWorkflowId) ?? "another workflow")
            : null,
        active: wf.active,
      },
    ];
  });
  return { workflows: workflowsOut, losingErrorWorkflow };
}

/**
 * Move workflows to another project, in one transaction. The workflows, their triggers (so the
 * webhook URLs stay), share links, runs and stats go with them. Credentials, variables and tables
 * stay in their project. Every moved workflow is off after the move. A credential id that the
 * target project does not have is cleared in the draft. Nothing moves when one check fails.
 * The caller must stop the schedulers and the node webhooks of active workflows first.
 */
export async function moveWorkflows(db: Db, input: MoveInput): Promise<{ moved: string[] }> {
  return db.transaction(async (tx) => {
    const { ids, rows } = await check(tx, input, true);
    const target = input.targetOrganizationId;
    const source = input.sourceOrganizationId;

    // The workflow rows are locked. A run that starts now waits for the move to end.
    const busy = await tx
      .selectDistinct({ id: run.workflowId })
      .from(run)
      .where(
        and(inArray(run.workflowId, ids), inArray(run.status, ["queued", "running", "waiting"])),
      );
    if (busy.length > 0) {
      const names = rows.filter((w) => busy.some((b) => b.id === w.id)).map((w) => w.name);
      throw new MoveError(
        "busy",
        `These workflows have runs that are not finished: ${names.join(", ")}. Wait or cancel the runs.`,
      );
    }

    const credentials = await tx
      .select({ id: credential.id })
      .from(credential)
      .where(eq(credential.organizationId, target));
    const haveCredentials = new Set(credentials.map((c) => c.id));

    // An error workflow must be in the same project as the workflow that uses it.
    const movedSet = new Set(ids);
    const now = new Date();
    await Promise.all(
      rows.map((wf) => {
        const graph = graphOf(wf.draftGraph);
        const draftGraph =
          graph === null
            ? wf.draftGraph
            : {
                ...graph,
                nodes: graph.nodes.map((n) =>
                  n.credentialId && !haveCredentials.has(n.credentialId)
                    ? { ...n, credentialId: null }
                    : n,
                ),
              };
        return tx
          .update(workflow)
          .set({
            organizationId: target,
            active: false,
            draftGraph,
            errorWorkflowId:
              wf.errorWorkflowId && movedSet.has(wf.errorWorkflowId) ? wf.errorWorkflowId : null,
            updatedAt: now,
          })
          .where(eq(workflow.id, wf.id));
      }),
    );
    // Workflows that stay use a moved workflow as error workflow: they lose it.
    await Promise.all([
      tx
        .update(workflow)
        .set({ errorWorkflowId: null })
        .where(and(eq(workflow.organizationId, source), inArray(workflow.errorWorkflowId, ids))),
      tx.update(trigger).set({ organizationId: target }).where(inArray(trigger.workflowId, ids)),
      tx
        .update(workflowShare)
        .set({ organizationId: target })
        .where(inArray(workflowShare.workflowId, ids)),
      tx.update(run).set({ organizationId: target }).where(inArray(run.workflowId, ids)),
      ...[runStats, nodeStats, errorStats].map((table) =>
        tx.update(table).set({ organizationId: target }).where(inArray(table.workflowId, ids)),
      ),
    ]);
    return { moved: ids };
  });
}
