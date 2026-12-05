// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { describe, it } from "node:test";
import { linkSignals } from "./link-signals";

describe("linkSignals", () => {
  it("aborts with the reason of the first source that aborts", () => {
    const a = new AbortController();
    const b = new AbortController();
    const linked = linkSignals([a.signal, undefined, b.signal]);
    assert.equal(linked.signal.aborted, false);
    b.abort("stop");
    assert.equal(linked.signal.reason, "stop");
    assert.equal(getEventListeners(a.signal, "abort").length, 0);
  });

  it("starts aborted when a source is aborted already", () => {
    const a = new AbortController();
    const done = new AbortController();
    done.abort("gone");
    const linked = linkSignals([a.signal, done.signal]);
    assert.equal(linked.signal.reason, "gone");
    assert.equal(getEventListeners(a.signal, "abort").length, 0);
  });

  it("leaves nothing on a long-lived source after dispose", () => {
    const shutdown = new AbortController();
    for (let i = 0; i < 1000; i++) linkSignals([shutdown.signal]).dispose();
    assert.equal(getEventListeners(shutdown.signal, "abort").length, 0);
  });
});
