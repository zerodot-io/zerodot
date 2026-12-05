// SPDX-License-Identifier: AGPL-3.0-only
import { DEFAULT_POOL, type QueueCounts, queueBacklog } from "@zerodot/queue";

/**
 * The answer of `GET /queue`. An autoscaler reads `runs.backlog` for the default pool, and
 * `pools.<name>.backlog` for another pool.
 */
export function backlogBody(queues: { pool: string; counts: QueueCounts }[]) {
  const pools: Record<string, { backlog: number }> = {};
  let runs = { backlog: 0 };
  for (const { pool, counts } of queues) {
    const entry = { backlog: queueBacklog(counts) };
    if (pool === DEFAULT_POOL) runs = entry;
    else pools[pool] = entry;
  }
  return { runs, pools };
}
