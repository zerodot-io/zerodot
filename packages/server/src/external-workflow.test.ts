// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { graphSchema, validateGraph } from "@zerodot/engine";
import { registry, validateGraphNodes } from "@zerodot/nodes";
import {
  type CatalogNode,
  convertExternalWorkflow,
  copySettings,
  isExternalWorkflow,
  matchNodeType,
  templateApiUrl,
  workflowOfTemplate,
} from "./external-workflow";

const P = "acme-nodes-base.";

const CATALOG: CatalogNode[] = [
  { type: "trigger.gmail", label: "Gmail Trigger" },
  { type: "gmail.api", label: "Gmail" },
  { type: "google_sheets.api", label: "Google Sheets" },
  { type: "slack.api", label: "Slack" },
  { type: "agent.run", label: "AI Agent" },
  { type: "agent.model.openai", label: "OpenAI Chat Model" },
  { type: "agent.model.azure", label: "Azure OpenAI Chat Model" },
  { type: "agent.model.gemini", label: "Gemini Chat Model" },
  { type: "agent.embedding.openai", label: "OpenAI Embeddings" },
  { type: "agent.tool.workflow", label: "Workflow Tool" },
  { type: "agent.tool.code", label: "Code Tool" },
  { type: "flow.execute_workflow", label: "Execute Workflow" },
  { type: "postgres.database", label: "Postgres" },
  { type: "postgres.memory", label: "Postgres Chat Memory" },
  { type: "email.send", label: "Send Email" },
];

const file = {
  name: "Orders",
  nodes: [
    {
      id: "a",
      name: "Every day",
      type: `${P}scheduleTrigger`,
      typeVersion: 1.2,
      position: [0, 0],
      parameters: {
        rule: { interval: [{ field: "days", triggerAtHour: 9, triggerAtMinute: 30 }] },
      },
    },
    {
      id: "b",
      name: "Get orders",
      type: `${P}httpRequest`,
      typeVersion: 4.2,
      position: [220, 0],
      parameters: {
        method: "POST",
        url: "=https://api.example.com/{{ $json.shop }}",
        sendHeaders: true,
        headerParameters: { parameters: [{ name: "x-key", value: "abc" }] },
        sendBody: true,
        specifyBody: "json",
        jsonBody: '{"limit": 10}',
      },
      retryOnFail: true,
      maxTries: 4,
    },
    {
      id: "c",
      name: "Big?",
      type: `${P}if`,
      typeVersion: 2,
      position: [440, 0],
      parameters: {
        conditions: {
          combinator: "and",
          conditions: [
            {
              leftValue: "={{ $json.total }}",
              rightValue: 100,
              operator: { type: "number", operation: "gt" },
            },
            {
              leftValue: "={{ $('Get orders').item.json.status }}",
              rightValue: "paid",
              operator: { type: "string", operation: "equals" },
            },
          ],
        },
      },
    },
    {
      id: "d",
      name: "Mark",
      type: `${P}set`,
      typeVersion: 3.4,
      position: [660, -100],
      parameters: {
        assignments: {
          assignments: [
            { name: "big", value: true, type: "boolean" },
            { name: "id", value: "={{ $json.id }}", type: "string" },
          ],
        },
        includeOtherFields: true,
      },
    },
    {
      id: "e",
      name: "Unknown app",
      type: `${P}someRareApp`,
      position: [660, 100],
      parameters: {},
    },
    { id: "f", name: "Note", type: `${P}stickyNote`, position: [0, 300], parameters: {} },
  ],
  connections: {
    "Every day": { main: [[{ node: "Get orders", type: "main", index: 0 }]] },
    "Get orders": { main: [[{ node: "Big?", type: "main", index: 0 }]] },
    "Big?": {
      main: [
        [{ node: "Mark", type: "main", index: 0 }],
        [{ node: "Unknown app", type: "main", index: 0 }],
      ],
    },
  },
};

describe("convertExternalWorkflow", () => {
  it("knows the shape and leaves a zerodot graph alone", () => {
    assert.equal(isExternalWorkflow(file), true);
    assert.equal(isExternalWorkflow({ schema: 1, nodes: [], edges: [] }), false);
    assert.equal(convertExternalWorkflow({ hello: 1 }), null);
  });

  it("converts nodes, settings, expressions, and edges", () => {
    const result = convertExternalWorkflow(file);
    assert.ok(result);
    const graph = graphSchema.parse(result.graph);
    validateGraph(graph);
    assert.equal(result.name, "Orders");
    assert.equal(graph.nodes.length, 5, "the sticky note is skipped");
    const byName = new Map(graph.nodes.map((node) => [node.name, node]));

    assert.deepEqual(byName.get("Every day")?.config, { expression: "30 9 * * *" });
    const http = byName.get("Get orders");
    assert.equal(http?.config.url, "https://api.example.com/{{ $input.shop }}");
    assert.deepEqual(http?.config.headers, { "x-key": "abc" });
    assert.deepEqual(http?.config.body, { limit: 10 });
    assert.deepEqual(http?.retry, { max: 4, backoffMs: 1000 });
    assert.deepEqual(byName.get("Big?")?.config.condition, {
      combinator: "and",
      conditions: [
        "{{ ($input.total) > 100 }}",
        '{{ ($node["Get orders"].data.status) == "paid" }}',
      ],
    });
    assert.deepEqual(byName.get("Mark")?.config, {
      fields: { big: true, id: "{{ $input.id }}" },
      keepInput: true,
    });
    const unknown = byName.get("Unknown app");
    assert.equal(unknown?.type, "flow.noop");
    assert.match(unknown?.notes ?? "", /someRareApp/);
    assert.equal(result.placeholders, 1);
    assert.deepEqual(result.checks, ["Unknown app"]);

    const ports = graph.edges.map(
      (edge) => `${edge.from}.${edge.fromPort}>${edge.to}.${edge.toPort}`,
    );
    assert.deepEqual(ports, ["a.out>b.in", "b.out>c.in", "c.true>d.in", "c.false>e.in"]);
    assert.deepEqual(validateGraphNodes(graph), []);
  });

  it("makes supply edges for a model on an agent", () => {
    const result = convertExternalWorkflow(
      {
        nodes: [
          { name: "Agent", type: "acme.agent", position: [0, 0], parameters: {} },
          { name: "Model", type: "acme.lmChatOpenAi", position: [0, 200], parameters: {} },
          { name: "Search", type: "acme.slackTool", position: [200, 200], parameters: {} },
        ],
        connections: {
          Model: { ai_languageModel: [[{ node: "Agent", type: "ai_languageModel", index: 0 }]] },
          Search: { ai_tool: [[{ node: "Agent", type: "ai_tool", index: 0 }]] },
        },
      },
      { nodes: CATALOG },
    );
    assert.ok(result);
    assert.deepEqual(
      result.graph.nodes.map((node) => node.type),
      ["agent.run", "agent.model.openai", "slack.api"],
    );
    assert.deepEqual(
      result.graph.edges.map((edge) => `${edge.fromPort}>${edge.toPort}`),
      ["supply>supply:model", "supply>supply:tools"],
    );
  });

  it("maps a switch on one value to cases, and a merge to its inputs", () => {
    const rule = (value: string) => ({
      conditions: {
        conditions: [
          { leftValue: "={{ $json.kind }}", rightValue: value, operator: { operation: "equals" } },
        ],
      },
    });
    const result = convertExternalWorkflow({
      nodes: [
        {
          name: "Route",
          type: "acme.switch",
          typeVersion: 3,
          parameters: {
            rules: { values: [rule("a"), rule("b")] },
            options: { fallbackOutput: "extra" },
          },
        },
        { name: "Join", type: "acme.merge", typeVersion: 3, parameters: {} },
      ],
      connections: {
        Route: {
          main: [
            [{ node: "Join", type: "main", index: 0 }],
            [{ node: "Join", type: "main", index: 1 }],
          ],
        },
      },
    });
    assert.ok(result);
    const route = result.graph.nodes[0];
    assert.deepEqual(route?.config, { value: "{{ ($input.kind) }}", cases: ["a", "b"] });
    assert.deepEqual(
      result.graph.edges.map((edge) => `${edge.fromPort}>${edge.toPort}`),
      ["a>input1", "b>input2"],
    );
    if (registry.get("logic.switch")) assert.deepEqual(validateGraphNodes(result.graph), []);
  });

  it("maps an if with one condition to an expression and with an or to a group", () => {
    const cond = (value: string) => ({
      leftValue: "={{ $json.kind }}",
      rightValue: value,
      operator: { operation: "equals" },
    });
    const ifWith = (combinator: string, values: string[]) =>
      convertExternalWorkflow({
        nodes: [
          {
            name: "Check",
            type: "acme.if",
            typeVersion: 2,
            parameters: { conditions: { combinator, conditions: values.map(cond) } },
          },
        ],
        connections: {},
      });
    assert.deepEqual(ifWith("and", ["a"])?.graph.nodes[0]?.config, {
      condition: '{{ ($input.kind) == "a" }}',
    });
    assert.deepEqual(ifWith("or", ["a", "b"])?.graph.nodes[0]?.config, {
      condition: {
        combinator: "or",
        conditions: ['{{ ($input.kind) == "a" }}', '{{ ($input.kind) == "b" }}'],
      },
    });
  });

  it("keeps an or group false for a condition with no operator, and maps startsWith", () => {
    const result = convertExternalWorkflow({
      nodes: [
        {
          name: "Check",
          type: "acme.if",
          typeVersion: 2,
          parameters: {
            conditions: {
              combinator: "or",
              conditions: [
                { leftValue: "={{ $json.k }}", rightValue: "a", operator: { operation: "regex" } },
                {
                  leftValue: "={{ $json.k }}",
                  rightValue: "b",
                  operator: { operation: "startsWith" },
                },
              ],
            },
          },
        },
      ],
      connections: {},
    });
    assert.deepEqual(result?.graph.nodes[0]?.config, {
      condition: {
        combinator: "or",
        conditions: ["{{ false }}", '{{ ($input.k).startsWith("b") }}'],
      },
    });
    assert.ok(result?.graph.nodes[0]?.notes || JSON.stringify(result).includes("operator"));
  });

  it("flags an expression that zerodot cannot read", () => {
    const result = convertExternalWorkflow({
      nodes: [
        {
          name: "Now",
          type: "acme.set",
          parameters: {
            assignments: { assignments: [{ name: "at", value: "={{ $now.toISO() }}" }] },
          },
        },
      ],
      connections: {},
    });
    assert.ok(result);
    assert.match(result.graph.nodes[0]?.notes ?? "", /names that zerodot does not know/);
  });

  it("ignores an unconnected legacy start node and maps a wired one to trigger.manual", () => {
    const ignored = convertExternalWorkflow({
      name: "Cal.com to Telegram",
      nodes: [
        { name: "Start", type: `${P}start`, position: [240, 300], parameters: {} },
        {
          name: "Webhook",
          type: `${P}webhook`,
          position: [440, 300],
          parameters: { httpMethod: "POST", path: "hook-1" },
        },
        { name: "Done", type: `${P}noOp`, position: [660, 300], parameters: {} },
      ],
      connections: {
        Webhook: { main: [[{ node: "Done", type: "main", index: 0 }]] },
      },
    });
    assert.ok(ignored);
    assert.deepEqual(
      ignored.graph.nodes.map((node) => node.name),
      ["Webhook", "Done"],
    );
    assert.deepEqual(ignored.graph.nodes[0]?.position, { x: 0, y: 0 });
    assert.equal(ignored.placeholders, 0);
    assert.deepEqual(ignored.checks, []);

    const wired = convertExternalWorkflow({
      nodes: [
        { name: "Start", type: `${P}start`, position: [0, 0], parameters: {} },
        { name: "Done", type: `${P}noOp`, position: [200, 0], parameters: {} },
      ],
      connections: {
        Start: { main: [[{ node: "Done", type: "main", index: 0 }]] },
      },
    });
    assert.ok(wired);
    assert.deepEqual(
      wired.graph.nodes.map((node) => node.type),
      ["trigger.manual", "flow.noop"],
    );
    assert.deepEqual(
      wired.graph.edges.map((edge) => `${edge.fromPort}>${edge.toPort}`),
      ["out>in"],
    );

    assert.equal(
      convertExternalWorkflow({
        nodes: [{ name: "Start", type: `${P}start`, position: [0, 0], parameters: {} }],
        connections: {},
      }),
      null,
    );
  });
});

describe("template links", () => {
  it("gives the API address of a template page", () => {
    assert.equal(
      templateApiUrl("https://www.example.com/workflows/8527-learn-the-basics/"),
      "https://api.example.com/api/templates/workflows/8527",
    );
    assert.equal(
      templateApiUrl("https://example.com/workflows/12"),
      "https://api.example.com/api/templates/workflows/12",
    );
    assert.equal(templateApiUrl("http://example.com/workflows/12"), null);
    assert.equal(templateApiUrl("https://example.com/p/a/workflows/0b1c"), null);
    assert.equal(templateApiUrl("not a link"), null);
  });

  it("finds the workflow in the answer", () => {
    const inner = { name: "Inner", nodes: [], connections: {} };
    assert.equal(workflowOfTemplate({ workflow: { name: "Outer", workflow: inner } }), inner);
    assert.deepEqual(
      workflowOfTemplate({ workflow: { name: "Outer", workflow: { nodes: [], connections: {} } } }),
      { name: "Outer", nodes: [], connections: {} },
    );
  });
});

describe("package nodes", () => {
  it("matches node types by name and kind", () => {
    const pick = (type: string) => matchNodeType(type, CATALOG)?.type ?? null;
    assert.equal(pick("acme.gmailTrigger"), "trigger.gmail");
    assert.equal(pick("acme.gmail"), "gmail.api");
    assert.equal(pick("acme.gmailTool"), "gmail.api");
    assert.equal(pick("acme.googleSheets"), "google_sheets.api");
    assert.equal(pick("acme.lmChatAzureOpenAi"), "agent.model.azure");
    assert.equal(pick("acme.lmChatGoogleGemini"), "agent.model.gemini");
    assert.equal(pick("acme.embeddingsOpenAi"), "agent.embedding.openai");
    assert.equal(pick("acme.memoryPostgresChat"), "postgres.memory");
    assert.equal(pick("acme.postgres"), "postgres.database");
    assert.equal(pick("acme.toolWorkflow"), "agent.tool.workflow");
    assert.equal(pick("acme.agent"), "agent.run");
    assert.equal(pick("acme.fooBar"), null);
  });

  it("copies settings with the names of config fields, also one level down", () => {
    const fields = [
      { name: "query" },
      { name: "sender" },
      { name: "readStatus", values: ["all", "unread", "read"] },
      { name: "downloadAttachments" },
    ];
    const result = copySettings(
      {
        simple: false,
        filters: { q: "x", sender: "={{ $json.from }}", readStatus: "both" },
        options: { downloadAttachments: true },
      },
      fields,
    );
    assert.deepEqual(result.config, { sender: "{{ $input.from }}", downloadAttachments: true });
    assert.deepEqual(result.missed, ["simple", "filters.q", "filters.readStatus"]);
  });

  it("keeps the original settings, and copies them when the node is installed", () => {
    const file = {
      nodes: [
        { name: "Mail", type: "acme.gmailTrigger", parameters: { filters: { sender: "a@b.c" } } },
      ],
      connections: {},
    };
    const pending = convertExternalWorkflow(file, { nodes: CATALOG });
    const node = pending?.graph.nodes[0];
    assert.equal(node?.type, "trigger.gmail");
    assert.deepEqual(node?.config, {});
    assert.deepEqual(node?.source, {
      type: "acme.gmailTrigger",
      params: { filters: { sender: "a@b.c" } },
    });
    assert.match(node?.notes ?? "", /Install the package/);

    const installed = convertExternalWorkflow(file, {
      nodes: CATALOG,
      fields: () => [{ name: "sender" }],
    });
    assert.deepEqual(installed?.graph.nodes[0]?.config, { sender: "a@b.c" });
  });
});
