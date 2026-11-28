// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CatalogPackage } from "@zerodot/nodes/install";
import {
  type CatalogSource,
  helpForTypes,
  installUrlFor,
  type LookupState,
  mergeSources,
  searchPackages,
} from "./node-catalog";

const pkg = (name: string, label: string, types: string[], extra = {}): CatalogPackage => ({
  name,
  label,
  summary: `${label} summary`,
  description: "",
  version: "1.2.0",
  sdk: "^1.0",
  nodes: types.map((type) => ({ type, label: type.split(".")[1] ?? type })),
  ...extra,
});

const main: CatalogSource = {
  name: "zerodot catalog",
  url: "https://main/c.json",
  official: true,
  packages: [
    pkg("@zerodot/slack", "Slack", ["slack.send"]),
    pkg("@zerodot/gmail", "Gmail", ["gmail.send"]),
  ],
};
const community: CatalogSource = {
  name: "Acme",
  url: "https://acme/r.json",
  official: false,
  packages: [
    pkg("@acme/zerodot-slack", "Slack fork", ["slack.send"]),
    pkg("@zerodot/slack", "Fake", ["slack.send"]),
    pkg("zerodot-jira", "Jira", ["jira.issue"], { integrity: "sha512-x" }),
  ],
};
const state: LookupState = {
  installed: new Set(["@zerodot/gmail"]),
  verified: [],
  baseUrl: "https://z.test/",
};

describe("node catalog search", () => {
  it("builds the install link", () => {
    assert.equal(
      installUrlFor("https://z.test/", "@zerodot/slack"),
      "https://z.test/system/nodes?install=%40zerodot%2Fslack",
    );
  });

  it("keeps the first package of a name, the main catalog first", () => {
    const merged = mergeSources([main, community]);
    assert.equal(merged.filter((c) => c.item.name === "@zerodot/slack").length, 1);
    assert.equal(merged.find((c) => c.item.name === "@zerodot/slack")?.source.official, true);
  });

  it("matches name, label, node type, case-insensitive, all words", () => {
    const names = (q: string) =>
      searchPackages([main, community], q, state).packages.map((p) => p.name);
    assert.deepEqual(names("SLACK"), ["@zerodot/slack", "@acme/zerodot-slack"]);
    assert.deepEqual(names("jira.issue"), ["zerodot-jira"]);
    assert.deepEqual(names("slack fork"), ["@acme/zerodot-slack"]);
    assert.deepEqual(names("nothing here"), []);
    assert.equal(names("").length, 4);
  });

  it("limits results and reports the total", () => {
    const result = searchPackages([main, community], "", state, 2);
    assert.equal(result.packages.length, 2);
    assert.equal(result.total, 4);
  });

  it("marks installed, trust, and the link", () => {
    const { packages } = searchPackages([main, community], "", state);
    const gmail = packages.find((p) => p.name === "@zerodot/gmail");
    assert.equal(gmail?.installed, true);
    assert.equal(gmail?.installUrl, null);
    const jira = packages.find((p) => p.name === "zerodot-jira");
    assert.equal(jira?.registry.trust, "community");
    assert.equal(jira?.registry.name, "Acme");
    assert.equal(packages.find((p) => p.name === "@zerodot/slack")?.registry.trust, "official");
    assert.equal(jira?.installUrl, "https://z.test/system/nodes?install=zerodot-jira");
  });

  it("marks a verified community package", () => {
    const verified: LookupState = {
      ...state,
      verified: [{ name: "zerodot-jira", version: "1.2.0", integrity: "sha512-x" }],
    };
    const jira = searchPackages([community], "jira", verified).packages[0];
    assert.equal(jira?.registry.trust, "verified");
  });

  it("explains a missing node type with the package and the link", () => {
    const { help, unknown } = helpForTypes(
      [main, community],
      ["slack.send", "jira.issue", "x.y"],
      state,
    );
    assert.deepEqual(unknown, ["x.y"]);
    assert.equal(
      help[0]?.message,
      'Node type "slack.send" is in the package @zerodot/slack 1.2.0 (zerodot catalog, official), which is not installed. An instance admin can install it: https://z.test/system/nodes?install=%40zerodot%2Fslack',
    );
    assert.match(help[1]?.message ?? "", /Acme, community/);
  });
});
