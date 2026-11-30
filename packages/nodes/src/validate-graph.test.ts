// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defineNode, graphSchema, type NodeDefinition } from "@zerodot/engine";
import { z } from "zod";
import { checkGraphNodes, placeholderIn } from "./validate-graph";

const chat = defineNode({
  type: "test.chat",
  label: "Chat",
  description: "Test node",
  category: "data",
  icon: "SourceCodeIcon",
  config: z.object({
    operation: z.enum(["send", "edit", "upload", "list"]).default("send"),
    messageType: z.enum(["chat", "inline"]).default("chat"),
    chatId: z
      .string()
      .optional()
      .meta({
        showWhen: { operation: ["send", "edit"] },
        hideWhen: { messageType: ["inline"] },
        requiredWhenShown: true,
      }),
    text: z
      .string()
      .default("")
      .meta({ showWhen: { operation: ["send"] }, requiredWhenShown: true }),
    channel: z
      .string()
      .optional()
      .meta({ requiredWhen: { operation: ["send", "edit", "list"] } }),
  }),
  defaultConfig: { operation: "send", messageType: "chat", text: "" },
  ports: { in: ["in"], out: ["out"] },
  async run() {
    return { port: "out", data: null };
  },
});

const registry = new Map<string, NodeDefinition>([[chat.type, chat as NodeDefinition]]);

const problemsFor = (config: Record<string, unknown>) =>
  checkGraphNodes(
    graphSchema.parse({
      schema: 1,
      edges: [],
      nodes: [
        {
          id: "a",
          name: "Send",
          type: "test.chat",
          config,
          position: { x: 0, y: 0 },
          credentialId: null,
          pinned: null,
          onError: "fail",
        },
      ],
    }),
    registry,
  );

describe("required fields", () => {
  it("names each required field that shows and is empty, after defaults", () => {
    assert.deepEqual(problemsFor({}), [
      '"Send": config.chatId is needed for operation send',
      '"Send": config.text is needed for operation send',
      '"Send": config.channel is needed for operation send',
    ]);
  });

  it("accepts values and expressions, and treats spaces as empty", () => {
    assert.deepEqual(problemsFor({ chatId: "1", text: "{{ $input.text }}", channel: "c" }), []);
    assert.deepEqual(problemsFor({ chatId: "  ", text: "hi", channel: "c" }), [
      '"Send": config.chatId is needed for operation send',
    ]);
  });

  it("skips fields that do not show, or that hideWhen hides", () => {
    assert.deepEqual(problemsFor({ operation: "edit", messageType: "inline", channel: "c" }), []);
    assert.deepEqual(problemsFor({ operation: "list" }), [
      '"Send": config.channel is needed for operation list',
    ]);
  });

  it("needs a requiredWhen field only when a condition holds", () => {
    assert.deepEqual(problemsFor({ operation: "upload" }), []);
  });
});

describe("placeholderIn", () => {
  it("finds placeholders", () => {
    for (const text of [
      "YOUR_CHAT_ID_HERE",
      "YOUR_API_KEY",
      "https://docs.google.com/spreadsheets/d/YOUR_SHEET_ID/edit",
      "REPLACE_WITH_TOKEN",
      "REPLACE_ME",
      "your chat id",
      "Enter API key",
      "add your email here",
      "<chat_id>",
      "<YOUR_ID>",
      "xxxx",
      "TODO",
      "changeme",
    ]) {
      assert.notEqual(placeholderIn(text), undefined, text);
    }
  });

  it("keeps real values", () => {
    for (const text of [
      "-1001234567890",
      "@my_channel",
      "THANK YOU FOR YOUR ORDER",
      "Add milk to list",
      "Your order is ready",
      "<b>Daily quote</b>",
      "ADD_MEMBER",
      "INSERT_ROWS",
      "{{ $input.YOUR_FIELD }}",
      "Hello {{ $vars.YOUR_NAME }}",
      "",
    ]) {
      assert.equal(placeholderIn(text), undefined, text);
    }
  });

  it("fails a save with a placeholder in config", () => {
    assert.ok(
      problemsFor({ chatId: "YOUR_CHAT_ID_HERE", text: "hi", channel: "c" }).some((p) =>
        p.includes('config.chatId: "YOUR_CHAT_ID_HERE" is a placeholder'),
      ),
    );
  });
});
