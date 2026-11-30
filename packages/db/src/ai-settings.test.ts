// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import {
  mergeAiProviderUpdate,
  openAiProvidersBlob,
  sealAiProvidersBlob,
  summarizeAiProviders,
} from "./ai-settings";

describe("ai-settings", () => {
  it("merges updates, preserves saved keys when blank, and masks summaries", () => {
    const first = mergeAiProviderUpdate([], {
      provider: "openai",
      enabled: true,
      apiKey: "sk-proj-1234567890abcdef",
      models: ["gpt-5.4", "gpt-5.4"],
    });
    assert.equal(first.length, 1);
    assert.deepEqual(first[0]?.models, ["gpt-5.4"]);

    const updated = mergeAiProviderUpdate(first, {
      provider: "openai",
      enabled: false,
      apiKey: "",
      models: ["gpt-5.4-mini"],
    });
    assert.equal(updated[0]?.apiKey, "sk-proj-1234567890abcdef");
    assert.equal(updated[0]?.enabled, false);

    const summaries = summarizeAiProviders(updated);
    assert.equal(summaries[0]?.hasKey, true);
    assert.equal(summaries[0]?.keyHint, "sk-…cdef");
    assert.equal("apiKey" in (summaries[0] ?? {}), false);
  });

  it("validates required key or baseUrl", () => {
    assert.throws(
      () => mergeAiProviderUpdate([], { provider: "anthropic", enabled: true }),
      /API key is required/,
    );
    assert.throws(
      () => mergeAiProviderUpdate([], { provider: "openai-compatible", enabled: true }),
      /base URL is required/,
    );
    assert.throws(
      () =>
        mergeAiProviderUpdate([], {
          provider: "openai-compatible",
          enabled: true,
          baseUrl: "ftp://example.com",
        }),
      /http or https/,
    );
  });

  it("seals and opens provider configs with AAD binding", () => {
    const key = randomBytes(32);
    const list = mergeAiProviderUpdate([], {
      provider: "google",
      enabled: true,
      apiKey: "AIzaSyExampleKey12345",
      models: ["gemini-2.5-pro"],
    });
    const sealed = sealAiProvidersBlob(key, list, "org_1");
    assert.deepEqual(openAiProvidersBlob(key, sealed, "org_1"), list);
    assert.throws(() => openAiProvidersBlob(key, sealed, "org_2"));
  });
});
