// SPDX-License-Identifier: AGPL-3.0-only
import { checkReady } from "@zerodot/queue";
import { getServices } from "./services.server";

// On globalThis: the web preview server sets the flag from the Vite config, which is another module graph.
const state = globalThis as typeof globalThis & { zerodotDraining?: boolean };

export function startDraining() {
  state.zerodotDraining = true;
}

/** Time between the stop signal and the close of the server. A load balancer stops sending requests in it. */
export function drainDelayMs(): number {
  const value = Number(process.env.ZERODOT_DRAIN_DELAY_MS ?? 0);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * The answer of `/readyz` in web and API: 200 when Postgres and Valkey answer, else 503.
 * It gives no details, because the path is public.
 */
export async function readyResponse(): Promise<Response> {
  const ok =
    !state.zerodotDraining &&
    (await checkReady([
      async () => {
        const { ping, redis } = await getServices();
        await Promise.all([ping(), redis.ping()]);
      },
    ]));
  return Response.json({ ok }, { status: ok ? 200 : 503 });
}
