// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fieldLabel } from "./field-label";

describe("fieldLabel", () => {
  it("gives title case words with acronyms", () => {
    assert.equal(fieldLabel("chatId"), "Chat ID");
    assert.equal(fieldLabel("hello_label"), "Hello Label");
    assert.equal(fieldLabel("max-items"), "Max Items");
    assert.equal(fieldLabel("HTTPMethod"), "HTTP Method");
    assert.equal(fieldLabel("webhookUrl"), "Webhook URL");
    assert.equal(fieldLabel("parse_mode"), "Parse Mode");
    assert.equal(fieldLabel("text"), "Text");
  });

  it("gives sentence case", () => {
    assert.equal(fieldLabel("baseUrl", { sentence: true }), "Base URL");
    assert.equal(fieldLabel("accessToken", { sentence: true }), "Access token");
  });

  it("keeps a key with no words", () => {
    assert.equal(fieldLabel("__"), "__");
  });
});
