// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parsePools, parseWorkerPools, poolFor, unservedPools } from "./pools";

const routes = parsePools('{"reports":{"projects":["o1"]},"mail":{"workflows":["w1"]}}');

describe("worker pools", () => {
  it("sends a run to the default pool when no route matches", () => {
    assert.equal(poolFor(routes, { organizationId: "o2", workflowId: "w2" }), "default");
    assert.equal(poolFor(parsePools(""), { organizationId: "o1", workflowId: "w1" }), "default");
  });

  it("lets a workflow route win over a project route", () => {
    assert.equal(poolFor(routes, { organizationId: "o1", workflowId: "w2" }), "reports");
    assert.equal(poolFor(routes, { organizationId: "o1", workflowId: "w1" }), "mail");
  });

  it("refuses a bad configuration", () => {
    assert.throws(() => parsePools("{"), /not valid JSON/);
    assert.throws(() => parsePools('{"a:b":{}}'), /bad pool name/);
    assert.throws(() => parsePools('{"default":{}}'), /cannot have routes/);
    assert.throws(() => parsePools('{"a":{"project":["o1"]}}'), /ZERODOT_POOLS/);
    assert.throws(
      () => parsePools('{"a":{"projects":["o1"]},"b":{"projects":["o1"]}}'),
      /pools "a" and "b"/,
    );
  });

  it("reads the pools of a worker", () => {
    assert.deepEqual(parseWorkerPools(undefined, routes), ["default"]);
    assert.deepEqual(parseWorkerPools("mail, default", routes), ["mail", "default"]);
    assert.throws(() => parseWorkerPools("other", routes), /not in ZERODOT_POOLS/);
  });

  it("finds pools with jobs and no worker", () => {
    const waiting = [
      { pool: "default", jobs: 2 },
      { pool: "reports", jobs: 1 },
      { pool: "mail", jobs: 0 },
    ];
    assert.deepEqual(unservedPools(waiting, [undefined]), ["reports"]);
    assert.deepEqual(unservedPools(waiting, [["reports"]]), ["default"]);
  });
});
