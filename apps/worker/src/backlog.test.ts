// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { backlogBody } from "./backlog";

test("the backlog counts waiting, prioritized and active jobs, not delayed ones", () => {
  const counts = { waiting: 1, prioritized: 2, active: 3, delayed: 50, failed: 7, completed: 9 };
  assert.deepEqual(
    backlogBody([
      { pool: "default", counts },
      { pool: "reports", counts: { ...counts, waiting: 0 } },
    ]),
    { runs: { backlog: 6 }, pools: { reports: { backlog: 5 } } },
  );
});
