// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { credentialLinkFor, credentialWarning } from "./credential-link";

describe("credential link", () => {
  it("builds the link with the type, workflow, and node", () => {
    assert.equal(
      credentialLinkFor("https://z.test/", "my proj", {
        type: "slack.bot",
        workflowId: "w1",
        nodeId: "n_1",
      }),
      "https://z.test/p/my%20proj/credentials?new=slack.bot&workflow=w1&node=n_1",
    );
  });

  it("leaves the workflow out when there is no node", () => {
    assert.equal(
      credentialLinkFor("https://z.test", "p", { type: "slack.bot", workflowId: "w1" }),
      "https://z.test/p/p/credentials?new=slack.bot",
    );
  });

  it("writes the message for an agent", () => {
    const warning = credentialWarning(
      {
        nodeId: "n1",
        nodeName: "Send Slack message",
        nodeType: "slack.api",
        credentialType: "slack.bot",
        credentialTypes: ["slack.bot"],
        reason: "none",
      },
      "https://z.test",
      "p",
      "w1",
    );
    assert.equal(
      warning.message,
      `The node "Send Slack message" (slack.api) needs a credential of type slack.bot. Ask the user to add it here: https://z.test/p/p/credentials?new=slack.bot&workflow=w1&node=n1. After that, call list_credentials and set credentialId, or the link sets it for you.`,
    );
  });
});
