// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { trustedClientIp } from "./client-ip";

describe("trustedClientIp", () => {
  it("uses the socket address and ignores the header without a trusted proxy", () => {
    assert.equal(trustedClientIp("6.6.6.6", "10.0.0.5", false), "10.0.0.5");
  });

  it("reads the first public address from the right behind a trusted proxy", () => {
    assert.equal(trustedClientIp("203.0.113.9", "10.0.0.5", true), "203.0.113.9");
    assert.equal(trustedClientIp("203.0.113.9, 172.18.0.2", "10.0.0.5", true), "203.0.113.9");
  });

  it("does not trust a value that the client forged on the left", () => {
    assert.equal(
      trustedClientIp("6.6.6.6, 203.0.113.9, 10.0.0.2", "10.0.0.5", true),
      "203.0.113.9",
    );
  });

  it("falls back when the header is empty or holds junk", () => {
    assert.equal(trustedClientIp(null, "10.0.0.5", true), "10.0.0.5");
    assert.equal(trustedClientIp("not-an-ip", "10.0.0.5", true), "10.0.0.5");
    assert.equal(trustedClientIp("192.168.1.4", "10.0.0.5", true), "192.168.1.4");
  });
});
