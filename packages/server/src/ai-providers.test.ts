// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decodeModelSelection, encodeModelSelection, resolveAvailableModels } from "./ai-providers";

describe("ai-providers", () => {
  it("encodes and decodes model selections including colons in model ids", () => {
    const encoded = encodeModelSelection("openai-compatible", "qwen3:32b");
    assert.equal(encoded, "openai-compatible:qwen3:32b");
    assert.deepEqual(decodeModelSelection(encoded), {
      provider: "openai-compatible",
      modelId: "qwen3:32b",
    });
    assert.equal(decodeModelSelection("unknown:gpt-4.1"), null);
    assert.equal(decodeModelSelection("openai:"), null);
  });

  it("lets project settings override instance settings per provider", () => {
    const models = resolveAvailableModels(
      [
        {
          provider: "openai",
          enabled: false,
          hasKey: true,
          keyHint: "sk-…1234",
          baseUrl: "",
          label: "",
          models: [],
        },
        {
          provider: "openai-compatible",
          enabled: true,
          hasKey: false,
          keyHint: null,
          baseUrl: "http://localhost:11434/v1",
          label: "Ollama",
          models: ["llama3.3", "qwen2.5-coder:14b"],
        },
      ],
      [
        {
          provider: "openai",
          enabled: true,
          hasKey: true,
          keyHint: "sk-…9999",
          baseUrl: "",
          label: "",
          models: [],
        },
        {
          provider: "anthropic",
          enabled: true,
          hasKey: true,
          keyHint: "sk-…abcd",
          baseUrl: "",
          label: "",
          models: [],
        },
      ],
    );

    assert.equal(
      models.some((m) => m.provider === "openai"),
      false,
    );
    assert.equal(
      models.some((m) => m.provider === "anthropic" && m.scope === "instance"),
      true,
    );
    assert.deepEqual(
      models.filter((m) => m.provider === "openai-compatible").map((m) => m.modelId),
      ["llama3.3", "qwen2.5-coder:14b"],
    );
  });
});
