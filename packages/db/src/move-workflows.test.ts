// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { graphSchema } from "@zerodot/engine";
import { eq } from "drizzle-orm";
import {
  createDb,
  forOrganization,
  MoveError,
  moveWorkflows,
  previewWorkflowMove,
  schema,
} from "./index";
import { resetDatabase, seedOrganization } from "./testing";

const url = process.env.DATABASE_URL;

const graph = (credentialId: string | null, extra: Record<string, unknown> = {}) => ({
  schema: 1,
  nodes: [
    {
      id: "n1",
      type: "http.request",
      name: "Call",
      position: { x: 0, y: 0 },
      config: { url: "{{ $vars.base }}", ...extra },
      credentialId,
    },
  ],
  edges: [],
});

describe("move workflows", { skip: !url }, () => {
  const handle = createDb(url ?? "postgres://unused");
  const { db } = handle;
  const now = new Date();

  before(async () => {
    await resetDatabase(handle);
    for (const id of ["src", "dst", "other"]) await seedOrganization(handle, id);
    for (const id of ["admin", "member", "outsider", "dstless"]) {
      await db.insert(schema.user).values({
        id,
        name: id,
        email: `${id}@x.test`,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      });
    }
    const members: [string, string, string][] = [
      ["admin", "src", "owner"],
      ["admin", "dst", "admin"],
      ["member", "src", "member"],
      ["member", "dst", "member"],
      ["dstless", "src", "owner"],
      ["outsider", "other", "owner"],
    ];
    for (const [userId, organizationId, role] of members) {
      await db.insert(schema.member).values({
        id: `${userId}-${organizationId}`,
        userId,
        organizationId,
        role,
        createdAt: now,
      });
    }
  });
  after(() => handle.close());

  beforeEach(async () => {
    await db.delete(schema.workflow);
    await db.delete(schema.credential);
    await db.delete(schema.variable);
  });

  async function addCredential(organizationId: string) {
    const [row] = await db
      .insert(schema.credential)
      .values({
        organizationId,
        name: `c-${Math.random()}`,
        type: "http.header",
        dataEncrypted: Buffer.from("x"),
      })
      .returning();
    if (!row) throw new Error("no credential");
    return row;
  }

  async function seedWorkflow(name: string, credentialId: string | null = null) {
    const scope = forOrganization(db, "src");
    const wf = await scope.workflows.create({ name });
    await scope.workflows.saveDraft(wf.id, graph(credentialId));
    await db.insert(schema.trigger).values({
      workflowId: wf.id,
      organizationId: "src",
      type: "webhook",
      config: { nodeId: "n1", token: `tok-${name}` },
    });
    await db.insert(schema.run).values({
      organizationId: "src",
      workflowId: wf.id,
      mode: "production",
      status: "succeeded",
      triggerType: "webhook",
    });
    await scope.workflows.setActive(wf.id, true);
    return wf;
  }

  const input = (userId: string, workflowIds: string[], target = "dst") => ({
    userId,
    sourceOrganizationId: "src",
    targetOrganizationId: target,
    workflowIds,
  });

  async function code(work: Promise<unknown>) {
    try {
      await work;
    } catch (error) {
      if (error instanceof MoveError) return error.code;
      throw error;
    }
    return null;
  }

  it("moves workflows with triggers, runs and shares, and turns them off", async () => {
    const a = await seedWorkflow("a");
    const b = await seedWorkflow("b");
    await forOrganization(db, "src").workflows.createShare({
      workflowId: a.id,
      file: {},
      createdBy: null,
    });
    const result = await moveWorkflows(db, input("admin", [a.id, b.id, a.id]));
    assert.deepEqual(result.moved.sort(), [a.id, b.id].sort());
    const dst = forOrganization(db, "dst");
    const moved = await dst.workflows.get(a.id);
    assert.equal(moved?.active, false);
    assert.equal(await forOrganization(db, "src").workflows.get(a.id), null);
    const triggers = await db
      .select()
      .from(schema.trigger)
      .where(eq(schema.trigger.workflowId, a.id));
    assert.deepEqual(
      triggers.map((t) => t.organizationId),
      ["dst"],
    );
    const runs = await db.select().from(schema.run).where(eq(schema.run.workflowId, a.id));
    assert.deepEqual(
      runs.map((r) => r.organizationId),
      ["dst"],
    );
    const shares = await db.select().from(schema.workflowShare);
    assert.deepEqual(
      shares.map((s) => s.organizationId),
      ["dst"],
    );
  });

  it("clears a draft credential that the target does not have", async () => {
    const foreign = await addCredential("src");
    const shared = await addCredential("dst");
    const lost = await seedWorkflow("lost", foreign.id);
    const kept = await seedWorkflow("kept", shared.id);
    const preview = await previewWorkflowMove(db, input("admin", [lost.id, kept.id]));
    const byName = new Map(preview.workflows.map((w) => [w.name, w]));
    assert.deepEqual(byName.get("lost")?.missingCredentials, ["Call"]);
    assert.deepEqual(byName.get("kept")?.missingCredentials, []);
    assert.deepEqual(byName.get("kept")?.missingVariables, ["base"]);
    await moveWorkflows(db, input("admin", [lost.id, kept.id]));
    const dst = forOrganization(db, "dst");
    const nodeOf = async (id: string) =>
      graphSchema.parse((await dst.workflows.get(id))?.draftGraph).nodes[0];
    assert.equal((await nodeOf(lost.id))?.credentialId, null);
    assert.equal((await nodeOf(kept.id))?.credentialId, shared.id);
    // Credentials never move.
    assert.equal((await db.select().from(schema.credential)).length, 2);
    assert.equal(
      (await db.select().from(schema.credential).where(eq(schema.credential.id, foreign.id)))[0]
        ?.organizationId,
      "src",
    );
  });

  it("breaks error workflow links in both directions", async () => {
    const a = await seedWorkflow("a");
    const b = await seedWorkflow("b");
    const c = await seedWorkflow("c");
    const scope = forOrganization(db, "src");
    await scope.workflows.updateSettings(a.id, { errorWorkflowId: b.id });
    await scope.workflows.updateSettings(c.id, { errorWorkflowId: a.id });
    const preview = await previewWorkflowMove(db, input("admin", [a.id]));
    assert.equal(preview.workflows[0]?.lostErrorWorkflow, "b");
    assert.deepEqual(preview.losingErrorWorkflow, ["c"]);
    await moveWorkflows(db, input("admin", [a.id]));
    assert.equal((await forOrganization(db, "dst").workflows.get(a.id))?.errorWorkflowId, null);
    assert.equal((await scope.workflows.get(c.id))?.errorWorkflowId, null);
  });

  it("checks the user in both projects", async () => {
    const a = await seedWorkflow("a");
    assert.equal(await code(moveWorkflows(db, input("outsider", [a.id]))), "forbidden");
    assert.equal(await code(moveWorkflows(db, input("dstless", [a.id]))), "forbidden");
    assert.equal(await code(moveWorkflows(db, input("nobody", [a.id]))), "forbidden");
    assert.equal(await code(previewWorkflowMove(db, input("outsider", [a.id]))), "forbidden");
    // The member role may move.
    assert.equal(await code(moveWorkflows(db, input("member", [a.id]))), null);
  });

  it("refuses the same project and an empty list", async () => {
    const a = await seedWorkflow("a");
    assert.equal(await code(moveWorkflows(db, input("admin", [a.id], "src"))), "same_project");
    assert.equal(await code(moveWorkflows(db, input("admin", []))), "empty");
  });

  it("moves nothing when one id is from another project", async () => {
    const a = await seedWorkflow("a");
    const foreign = await forOrganization(db, "other").workflows.create({ name: "foreign" });
    assert.equal(await code(moveWorkflows(db, input("admin", [a.id, foreign.id]))), "not_found");
    assert.equal(
      await code(moveWorkflows(db, input("admin", [a.id, "00000000-0000-4000-8000-000000000000"]))),
      "not_found",
    );
    assert.ok(await forOrganization(db, "src").workflows.get(a.id));
    assert.equal(
      (await db.select().from(schema.workflow).where(eq(schema.workflow.id, foreign.id)))[0]
        ?.organizationId,
      "other",
    );
  });

  it("refuses a workflow with a run that is not finished, and moves nothing", async () => {
    const a = await seedWorkflow("a");
    const b = await seedWorkflow("b");
    await db.insert(schema.run).values({
      organizationId: "src",
      workflowId: b.id,
      mode: "production",
      status: "waiting",
      triggerType: "webhook",
    });
    await assert.rejects(
      moveWorkflows(db, input("admin", [a.id, b.id])),
      (error: unknown) =>
        error instanceof MoveError && error.code === "busy" && error.message.includes("b"),
    );
    // One transaction: the first workflow did not move either.
    assert.ok(await forOrganization(db, "src").workflows.get(a.id));
    const triggers = await db
      .select()
      .from(schema.trigger)
      .where(eq(schema.trigger.workflowId, a.id));
    assert.equal(triggers[0]?.organizationId, "src");
  });
});
