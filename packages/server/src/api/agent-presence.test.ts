// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AgentState } from "@zerodot/queue";
import { noteAgent, type Principal } from "./context.server";

function recorder(apiKeyId: string | null) {
  const calls: [string, string, AgentState][] = [];
  const principal: Principal = { organizationId: "o1", role: "member", userId: null, apiKeyId };
  const services = {
    agentActive: async (organizationId: string, workflowId: string, state: AgentState) => {
      calls.push([organizationId, workflowId, state]);
    },
  };
  return { calls, ctx: { principal, services } };
}

describe("noteAgent", () => {
  it("tells editors that a key works on a workflow", () => {
    const { calls, ctx } = recorder("k1");
    noteAgent(ctx, "/workflows/:id", { id: "w1" });
    noteAgent(ctx, "/workflows/:id/test", { id: "w1" });
    assert.deepEqual(calls, [
      ["o1", "w1", "working"],
      ["o1", "w1", "working"],
    ]);
  });

  it("says that the agent waits during wait-for-setup", () => {
    const { calls, ctx } = recorder("k1");
    noteAgent(ctx, "/workflows/:id/wait-for-setup", { id: "w1" });
    assert.deepEqual(calls, [["o1", "w1", "waiting"]]);
  });

  it("ignores a session, and routes without one workflow", () => {
    const session = recorder(null);
    noteAgent(session.ctx, "/workflows/:id", { id: "w1" });
    const key = recorder("k1");
    noteAgent(key.ctx, "/workflows", {});
    noteAgent(key.ctx, "/runs/:id", { id: "r1" });
    assert.equal(session.calls.length + key.calls.length, 0);
  });

  it("does not throw when the event cannot be sent", async () => {
    const { ctx } = recorder("k1");
    noteAgent(
      { ...ctx, services: { agentActive: () => Promise.reject(new Error("down")) } },
      "/workflows/:id",
      { id: "w1" },
    );
    await new Promise((resolve) => setImmediate(resolve));
  });
});
