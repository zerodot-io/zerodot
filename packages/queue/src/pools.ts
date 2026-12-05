// SPDX-License-Identifier: AGPL-3.0-only
import { z } from "zod";

/** Runs with no route go here. Its queue keeps the old name, so queued jobs stay valid. */
export const DEFAULT_POOL = "default";
const POOL_NAME = /^[a-z0-9-]{1,32}$/;

const routesSchema = z.record(
  z.string(),
  z.strictObject({
    projects: z.array(z.string().min(1)).default([]),
    workflows: z.array(z.string().min(1)).default([]),
  }),
);

function checkPoolName(name: string) {
  if (name === DEFAULT_POOL) {
    throw new Error(`ZERODOT_POOLS: the pool "${DEFAULT_POOL}" cannot have routes`);
  }
  if (!POOL_NAME.test(name)) {
    throw new Error(
      `ZERODOT_POOLS: bad pool name "${name}". Use 1 to 32 lower case letters, digits or -`,
    );
  }
}

export type PoolRoutes = {
  /** The pools with routes, without the default pool. */
  names: string[];
  byProject: Map<string, string>;
  byWorkflow: Map<string, string>;
};

/**
 * Read `ZERODOT_POOLS`, for example `{"reports":{"projects":["<id>"],"workflows":["<id>"]}}`.
 * Web, API and workers must all get the same value. A bad value stops the process at start.
 */
export function parsePools(text: string | undefined): PoolRoutes {
  const routes: PoolRoutes = { names: [], byProject: new Map(), byWorkflow: new Map() };
  if (!text?.trim()) return routes;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("ZERODOT_POOLS is not valid JSON");
  }
  const parsed = routesSchema.safeParse(json);
  if (!parsed.success) throw new Error(`ZERODOT_POOLS: ${z.prettifyError(parsed.error)}`);
  const add = (map: Map<string, string>, id: string, pool: string) => {
    const other = map.get(id);
    if (other && other !== pool) {
      throw new Error(`ZERODOT_POOLS: ${id} is in the pools "${other}" and "${pool}"`);
    }
    map.set(id, pool);
  };
  for (const [pool, route] of Object.entries(parsed.data)) {
    checkPoolName(pool);
    routes.names.push(pool);
    for (const id of route.projects) add(routes.byProject, id, pool);
    for (const id of route.workflows) add(routes.byWorkflow, id, pool);
  }
  return routes;
}

/** A workflow route wins over a project route. */
export function poolFor(
  routes: PoolRoutes,
  target: { organizationId: string; workflowId: string },
): string {
  return (
    routes.byWorkflow.get(target.workflowId) ??
    routes.byProject.get(target.organizationId) ??
    DEFAULT_POOL
  );
}

/** Read `ZERODOT_WORKER_POOLS`: the pools that one worker serves, comma separated. */
export function parseWorkerPools(text: string | undefined, routes: PoolRoutes): string[] {
  const wanted = [
    ...new Set(
      (text ?? "")
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean),
    ),
  ];
  if (wanted.length === 0) return [DEFAULT_POOL];
  const known = [DEFAULT_POOL, ...routes.names];
  for (const name of wanted) {
    if (!known.includes(name)) {
      throw new Error(`ZERODOT_WORKER_POOLS: "${name}" is not in ZERODOT_POOLS`);
    }
  }
  return wanted;
}

/** The pools that have waiting jobs and no worker. `served` holds the pools of each live worker. */
export function unservedPools(
  waiting: { pool: string; jobs: number }[],
  served: (string[] | undefined)[],
): string[] {
  // A worker of an older release sends no list. It serves the default pool.
  const live = new Set(served.flatMap((pools) => pools ?? [DEFAULT_POOL]));
  return waiting.filter((w) => w.jobs > 0 && !live.has(w.pool)).map((w) => w.pool);
}
