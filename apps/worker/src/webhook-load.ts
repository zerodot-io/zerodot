// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Open-loop load test of one webhook. It sends requests at a fixed rate, whatever the server does,
 * so time spent in a queue shows in the latency. Run it against a test install only.
 *
 *   pnpm --filter @zerodot/worker load:webhook --url http://localhost:3000/hooks/<token> \
 *     --rps 200 --seconds 30 [--api http://localhost:3000 --key zerodot_...]
 *
 * With --api and --key it also waits until no run is queued or running, and reports that time.
 */
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    url: { type: "string" },
    rps: { type: "string", default: "50" },
    seconds: { type: "string", default: "30" },
    "max-open": { type: "string", default: "2000" },
    api: { type: "string" },
    key: { type: "string" },
  },
});

const url = values.url;
const rps = Number(values.rps);
const seconds = Number(values.seconds);
const maxOpen = Number(values["max-open"]);
if (!url || !(rps > 0) || !(seconds > 0) || !(maxOpen > 0)) {
  console.error("Use: --url <webhook url> [--rps 50] [--seconds 30] [--api <url> --key <key>]");
  process.exit(1);
}

const total = Math.round(rps * seconds);
const latencies: number[] = [];
const statuses = new Map<string, number>();
const count = (status: string) => statuses.set(status, (statuses.get(status) ?? 0) + 1);
const open = new Set<Promise<void>>();

const start = performance.now();
async function send(plannedAt: number) {
  let status = "error";
  try {
    const response = await fetch(url as string, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ n: 1 }),
      signal: AbortSignal.timeout(60_000),
    });
    await response.arrayBuffer();
    status = String(response.status);
  } catch {
    // Counted as an error.
  }
  count(status);
  // From the planned time, so a late start counts too.
  latencies.push(performance.now() - plannedAt);
}

for (let i = 0; i < total; i++) {
  const plannedAt = start + (i * 1000) / rps;
  const wait = plannedAt - performance.now();
  if (wait > 1) await new Promise((resolve) => setTimeout(resolve, wait));
  if (open.size >= maxOpen) {
    count("not-sent");
    continue;
  }
  const request: Promise<void> = send(plannedAt).finally(() => open.delete(request));
  open.add(request);
}
await Promise.all(open);
const sendSeconds = (performance.now() - start) / 1000;

latencies.sort((a, b) => a - b);
const percentile = (p: number) =>
  Math.round(latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))] ?? 0);
const accepted = [...statuses].reduce((n, [s, c]) => (s.startsWith("2") ? n + c : n), 0);

/**
 * True while one of the newest runs of the project is queued or running. The queue takes runs in
 * order, so when the newest runs are done, the older ones are done too.
 */
async function hasOpenRuns(): Promise<boolean> {
  const response = await fetch(`${values.api}/api/v1/runs?limit=100`, {
    headers: { authorization: `Bearer ${values.key}` },
  });
  if (!response.ok) throw new Error(`The runs list answered ${response.status}`);
  const body = (await response.json()) as { items: { status: string }[] };
  return body.items.some((run) => run.status === "queued" || run.status === "running");
}

let drainedSeconds: number | undefined;
if (values.api && values.key) {
  const deadline = Date.now() + 10 * 60_000;
  while (await hasOpenRuns()) {
    if (Date.now() > deadline) throw new Error("Runs are still open after 10 minutes");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  drainedSeconds = (performance.now() - start) / 1000;
}

console.log(
  JSON.stringify(
    {
      requestedRps: rps,
      sent: latencies.length,
      accepted,
      acceptedRps: Math.round(accepted / sendSeconds),
      statuses: Object.fromEntries(statuses),
      latencyMs: { p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99) },
      ...(drainedSeconds === undefined
        ? {}
        : {
            drainedSeconds: Math.round(drainedSeconds * 10) / 10,
            runsPerSecond: Math.round(accepted / drainedSeconds),
          }),
    },
    null,
    2,
  ),
);
