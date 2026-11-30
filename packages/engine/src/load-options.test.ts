// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import {
  configValue,
  dependsOnPath,
  idFromText,
  loadOptionsProblems,
  normalizeLoadedOptions,
  plainConfigValues,
} from "./load-options";
import { defineNode, LOAD_OPTIONS_MAX } from "./node";

const node = (config: z.ZodType, loadOptions?: Record<string, () => []>) =>
  defineNode({
    type: "test.node",
    label: "Test",
    category: "integration",
    icon: "Globe02Icon",
    config,
    defaultConfig: {},
    ports: { in: ["in"], out: ["out"] },
    loadOptions,
    run: () => ({ port: "out", data: null }),
  });

describe("normalizeLoadedOptions", () => {
  it("takes a list or a page", () => {
    assert.deepEqual(normalizeLoadedOptions([{ label: "A", value: "a" }]), {
      options: [{ label: "A", value: "a" }],
      nextCursor: null,
    });
    assert.deepEqual(
      normalizeLoadedOptions({
        options: [{ label: "B", value: 2, description: "two" }],
        nextCursor: "n",
      }),
      { options: [{ label: "B", value: 2, description: "two" }], nextCursor: "n" },
    );
  });

  it("drops bad options and cuts long lists", () => {
    const result = normalizeLoadedOptions([
      { label: "ok", value: "1" },
      { label: "no value" },
      { label: "object", value: {} },
      null,
      { label: 5, value: 5 },
    ]);
    assert.deepEqual(result.options, [
      { label: "ok", value: "1" },
      { label: "5", value: 5 },
    ]);
    const many = Array.from({ length: LOAD_OPTIONS_MAX + 5 }, (_, i) => ({
      label: `${i}`,
      value: i,
    }));
    assert.equal(normalizeLoadedOptions(many).options.length, LOAD_OPTIONS_MAX);
  });

  it("throws when the result is not a list", () => {
    assert.throws(() => normalizeLoadedOptions({ items: [] }), /did not return a list/);
    assert.throws(() => normalizeLoadedOptions(undefined), /did not return a list/);
  });
});

describe("loadOptionsProblems", () => {
  it("is empty for a good node and a node without loaders", () => {
    const config = z.object({
      pipelineId: z.string().meta({ loadOptions: "pipelines" }),
      stageId: z
        .string()
        .optional()
        .meta({ loadOptions: "stages", dependsOn: ["pipelineId"] }),
      tags: z.array(z.string()).meta({ loadOptions: "pipelines", urlPattern: "/p/(\\d+)" }),
    });
    assert.deepEqual(
      loadOptionsProblems(node(config, { pipelines: () => [], stages: () => [] })),
      [],
    );
    assert.deepEqual(loadOptionsProblems(node(z.object({ a: z.string() }))), []);
  });

  it("finds a missing loader, a wrong dependsOn, and a bad pattern", () => {
    const config = z.object({
      a: z.string().meta({ loadOptions: "missing" }),
      b: z.string().meta({ loadOptions: "ok", dependsOn: ["nope"], urlPattern: "(" }),
    });
    const problems = loadOptionsProblems(node(config, { ok: () => [] }));
    assert.equal(problems.length, 3);
    assert.match(problems[0] ?? "", /"missing"/);
    assert.match(problems[1] ?? "", /"nope"/);
    assert.match(problems[2] ?? "", /urlPattern/);
  });
});

describe("nested fields", () => {
  const config = z.object({
    pipelineId: z.string().meta({ loadOptions: "pipelines" }),
    additionalFields: z
      .object({
        ownerId: z.string().meta({ loadOptions: "owners", dependsOn: ["pipelineId"] }),
        stageId: z.string().meta({ loadOptions: "stages", dependsOn: [".pipelineId"] }),
        pipelineId: z.string(),
      })
      .partial()
      .optional(),
    lineItems: z.array(
      z.object({
        storeId: z.string(),
        productId: z.string().meta({ loadOptions: "products", dependsOn: [".storeId"] }),
        bad: z.string().meta({ loadOptions: "missing", dependsOn: [".nope", "lineItems.storeId"] }),
      }),
    ),
  });

  it("checks loaders and paths at any depth", () => {
    const none = (): [] => [];
    const loaders = { pipelines: none, owners: none, stages: none, products: none };
    assert.deepEqual(loadOptionsProblems(node(config, loaders)), [
      'test.node: field "lineItems.bad" names the options loader "missing", which the node does not have',
      'test.node: field "lineItems.bad" depends on ".nope", which is not in the config',
    ]);
  });

  it("finds the value of a dependsOn path", () => {
    const value = { pipelineId: "p", lineItems: [{ storeId: "a" }, { storeId: "b" }] };
    const field = ["lineItems", 1, "productId"];
    assert.deepEqual(dependsOnPath(".storeId", field), ["lineItems", 1, "storeId"]);
    assert.equal(configValue(value, dependsOnPath(".storeId", field)), "b");
    assert.equal(configValue(value, dependsOnPath("pipelineId", field)), "p");
    assert.equal(configValue(value, dependsOnPath("lineItems.0.storeId", field)), "a");
    assert.equal(configValue(value, ["missing", 3]), undefined);
  });
});

describe("idFromText", () => {
  it("keeps the group when the text matches", () => {
    const pattern = "app\\.hubspot\\.com/contacts/\\d+/record/0-1/(\\d+)";
    assert.equal(idFromText("https://app.hubspot.com/contacts/1/record/0-1/42", pattern), "42");
    assert.equal(idFromText("42", pattern), "42");
    assert.equal(idFromText("x", undefined), "x");
    assert.equal(idFromText("x", "("), "x");
  });
});

describe("plainConfigValues", () => {
  it("leaves out expressions", () => {
    assert.deepEqual(
      plainConfigValues({ a: "1", b: "{{ $input.x }}", c: 2, d: ["x", "{{ 1 }}"], e: ["y"] }),
      { a: "1", c: 2, e: ["y"] },
    );
    assert.deepEqual(
      plainConfigValues({ o: { a: "{{ x }}", b: 1 }, l: [{ a: "{{ x }}", b: 2 }, { b: 3 }] }),
      { o: { b: 1 }, l: [{ b: 2 }, { b: 3 }] },
    );
  });
});
