// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defineNode, graphSchema, type NodeDefinition } from "@zerodot/engine";
import { z } from "zod";
import { checkGraphNodes } from "./validate-graph";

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
