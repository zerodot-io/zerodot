// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UIMessage } from "ai";
import { deriveThreadTitle } from "./ai-chat-history";

function userMsg(id: string, text: string): UIMessage {
  return { id, role: "user", parts: [{ type: "text", text }] };
}

describe("ai-chat-history", () => {
  it("derives a concise title from the first user message", () => {
    assert.equal(deriveThreadTitle([]), "New chat");
    assert.equal(
      deriveThreadTitle([userMsg("1", "  Build   a Slack   webhook  ")]),
      "Build a Slack webhook",
    );
    const long = "a".repeat(80);
    const title = deriveThreadTitle([userMsg("2", long)]);
    assert.equal(title.length, 60);
    assert.ok(title.endsWith("…"));
  });
});
