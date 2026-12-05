// SPDX-License-Identifier: AGPL-3.0-only
import { type QueueCounts, queueBacklog } from "@zerodot/queue";

/** The answer of `GET /queue`. An autoscaler reads `runs.backlog`. */
export function backlogBody(runs: QueueCounts) {
  return { runs: { backlog: queueBacklog(runs) } };
}
