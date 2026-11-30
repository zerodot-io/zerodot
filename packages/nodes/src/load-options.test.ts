// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRegistry, defineNode, type LoadOptionsContext } from "@zerodot/engine";
import { z } from "zod";
import { loadNodeOptions } from "./load-options";

const seen: LoadOptionsContext[] = [];

const registry = createRegistry([
  defineNode({
    type: "demo.crm",
    label: "CRM",
    category: "integration",
    icon: "Globe02Icon",
    config: z.object({
      pipelineId: z.string().meta({ loadOptions: "pipelines" }),
      stageId: z.string().meta({ loadOptions: "stages", dependsOn: ["pipelineId"] }),
    }),
    defaultConfig: { pipelineId: "", stageId: "" },
    credentialTypes: ["demo.token"],
    ports: { in: ["in"], out: ["out"] },
    loadOptions: {
      pipelines: async (ctx) => {
        seen.push(ctx);
        return [{ label: "Sales", value: "p1" }];
      },
      stages: ({ config }) => [{ label: `Stage of ${String(config.pipelineId)}`, value: 7 }],
      leaky: ({ credential }) => {
        throw new Error(`401 for token ${String(credential?.data.token)}`);
      },
      slow: ({ signal }) =>
        new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("x")))),
    },
    run: () => ({ port: "out", data: null }),
  }),
]);

const credential = { type: "demo.token", data: { token: "secret-token" } };

describe("loadNodeOptions", () => {
  it("runs the loader with the credential, the plain config, and the search", async () => {
    const page = await loadNodeOptions(registry, {
      nodeType: "demo.crm",
      loader: "pipelines",
      config: { pipelineId: "p1", stageId: "{{ $input.stage }}" },
      credential,
      search: "  sal ",
      path: ["pipelineId"],
    });
    assert.deepEqual(page, { options: [{ label: "Sales", value: "p1" }], nextCursor: null });
    assert.deepEqual(seen[0]?.config, { pipelineId: "p1" });
    assert.equal(seen[0]?.search, "sal");
    assert.equal(seen[0]?.cursor, undefined);
    assert.deepEqual(seen[0]?.credential, credential);
    assert.deepEqual(seen[0]?.path, ["pipelineId"]);
  });

  it("gives the values of other fields", async () => {
    const page = await loadNodeOptions(registry, {
      nodeType: "demo.crm",
      loader: "stages",
      config: { pipelineId: "p9" },
      credential: null,
    });
    assert.deepEqual(page.options, [{ label: "Stage of p9", value: 7 }]);
  });

  it("hides credential values in the error", async () => {
    await assert.rejects(
      loadNodeOptions(registry, { nodeType: "demo.crm", loader: "leaky", config: {}, credential }),
      (error: Error) => error.message === "401 for token ***",
    );
  });

  it("stops a slow loader", async () => {
    await assert.rejects(
      loadNodeOptions(registry, {
        nodeType: "demo.crm",
        loader: "slow",
        config: {},
        credential: null,
        timeoutMs: 20,
      }),
      /did not load in/,
    );
  });

  it("refuses an unknown node, loader, or credential type", async () => {
    const base = { config: {}, credential: null };
    await assert.rejects(
      loadNodeOptions(registry, { ...base, nodeType: "x", loader: "pipelines" }),
      /Unknown node type/,
    );
    await assert.rejects(
      loadNodeOptions(registry, { ...base, nodeType: "demo.crm", loader: "toString" }),
      /no options loader/,
    );
    await assert.rejects(
      loadNodeOptions(registry, {
        ...base,
        nodeType: "demo.crm",
        loader: "pipelines",
        credential: { type: "other", data: {} },
      }),
      /credential type/,
    );
  });
});
