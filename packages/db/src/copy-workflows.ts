// SPDX-License-Identifier: AGPL-3.0-only
import { type Graph, graphSchema, variableKeysUsed } from "@zerodot/engine";
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "./client";
import { credential, dataTable, member, trigger, variable, workflow } from "./schema";

/** Roles that may copy workflows. `owner`, `admin` and `member` can edit workflows. */
const COPY_ROLES = ["owner", "admin", "member"];

export type CopyErrorCode = "forbidden" | "not_found" | "same_project" | "empty";

export class CopyError extends Error {
  constructor(
    readonly code: CopyErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "CopyError";
  }
}

export type CopyInput = {
  userId: string;
  sourceOrganizationId: string;
  targetOrganizationId: string;
  workflowIds: string[];
};

/** What the target project does not have, for one workflow. */
export type CopyWarning = {
  workflowId: string;
  name: string;
  /** Names of nodes that use a credential that the target project does not have. */
  missingCredentials: string[];
  /** Variable keys that the target project does not have. */
  missingVariables: string[];
  /** Names of nodes that use a data table that the target project does not have. */
  missingTables: string[];
  /** Names of Execute Workflow nodes that call a workflow that does not exist in the target. */
  externalCalls: string[];
  /** The error workflow does not exist in the target project. */
  lostErrorWorkflow: string | null;
};

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Reader = Db | Tx;

const canCopy = (role: string) => role.split(",").some((r) => COPY_ROLES.includes(r.trim()));

/** Throws unless the user can edit workflows in both projects and all ids are in the source. */
async function check(db: Reader, input: CopyInput) {
  const ids = [...new Set(input.workflowIds)];
  if (ids.length === 0) throw new CopyError("empty", "Select at least one workflow");
  if (input.sourceOrganizationId === input.targetOrganizationId) {
    throw new CopyError("same_project", "Pick another project");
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
    if (!row || !canCopy(row.role)) {
      throw new CopyError("forbidden", "You cannot copy workflows to this project");
    }
  }
  const rows = await db
    .select()
    .from(workflow)
    .where(and(inArray(workflow.id, ids), eq(workflow.organizationId, input.sourceOrganizationId)));
  if (rows.length !== ids.length) throw new CopyError("not_found", "Workflow not found");
  return { ids, rows };
}

function graphOf(value: unknown): Graph | null {
  const parsed = graphSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export type CopyPreview = {
  workflows: CopyWarning[];
};

/** What each workflow needs that the target project does not have. Does not change data. */
export async function previewWorkflowCopy(db: Db, input: CopyInput): Promise<CopyPreview> {
  const { ids, rows } = await check(db, input);
  const [credentials, variables, tables, targetWorkflows] = await Promise.all([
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
      .select({ id: workflow.id, name: workflow.name })
      .from(workflow)
      .where(eq(workflow.organizationId, input.targetOrganizationId)),
  ]);
  const haveCredentials = new Set(credentials.map((c) => c.id));
  const haveVariables = new Set(variables.map((v) => v.key));
  const haveTables = new Set(tables.flatMap((t) => [t.id, t.name]));
  const targetWorkflowIds = new Set(targetWorkflows.map((w) => w.id));

  const workflowsOut = ids.flatMap((id) => {
    const wf = rows.find((w) => w.id === id);
    if (!wf) return [];
    const graphs = [graphOf(wf.draftGraph)].filter((g): g is Graph => g !== null);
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
          if (config.workflowId !== "" && !targetWorkflowIds.has(config.workflowId)) {
            externalCalls.add(node.name);
          }
        }
      }
      for (const key of variableKeysUsed(graph)) {
        if (!haveVariables.has(key)) missingVariables.add(key);
      }
    }
    const lostErrorWorkflow =
      wf.errorWorkflowId && !targetWorkflowIds.has(wf.errorWorkflowId) ? wf.name : null;
    return [
      {
        workflowId: id,
        name: wf.name,
        missingCredentials: [...missingCredentials].sort(),
        missingVariables: [...missingVariables].sort(),
        missingTables: [...missingTables].sort(),
        externalCalls: [...externalCalls].sort(),
        lostErrorWorkflow,
      },
    ];
  });
  return { workflows: workflowsOut };
}

/**
 * Copy workflows to another project, in one transaction. The workflows and their triggers are copied.
 * Credentials, variables and tables stay in their project. Every copied workflow is off. A credential
 * id that the target project does not have is cleared in the draft. Nothing copies when one check fails.
 */
export async function copyWorkflows(
  db: Db,
  input: CopyInput,
): Promise<{ copied: { id: string; name: string }[] }> {
  return db.transaction(async (tx) => {
    const { rows } = await check(tx, input);
    const target = input.targetOrganizationId;

    const credentials = await tx
      .select({ id: credential.id })
      .from(credential)
      .where(eq(credential.organizationId, target));
    const haveCredentials = new Set(credentials.map((c) => c.id));

    const targetWorkflows = await tx
      .select({ id: workflow.id })
      .from(workflow)
      .where(eq(workflow.organizationId, target));
    const targetWorkflowIds = new Set(targetWorkflows.map((w) => w.id));

    const copied: { id: string; name: string }[] = [];

    for (const wf of rows) {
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

      const newId = `wf_${crypto.randomUUID().slice(0, 8)}`;
      const errorWorkflowId =
        wf.errorWorkflowId && targetWorkflowIds.has(wf.errorWorkflowId) ? wf.errorWorkflowId : null;

      await tx.insert(workflow).values({
        id: newId,
        organizationId: target,
        name: wf.name,
        draftGraph,
        errorWorkflowId,
        active: false,
      });

      // Copy triggers
      const triggers = await tx.select().from(trigger).where(eq(trigger.workflowId, wf.id));
      for (const t of triggers) {
        await tx.insert(trigger).values({
          ...t,
          id: undefined,
          workflowId: newId,
        });
      }

      copied.push({ id: newId, name: wf.name });
    }

    return { copied };
  });
}
