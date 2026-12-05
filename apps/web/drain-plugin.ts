// SPDX-License-Identifier: AGPL-3.0-only
import { setTimeout as sleep } from "node:timers/promises";
import type { Plugin } from "vite";

const positive = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/**
 * `vite preview` closes its server on SIGTERM, and that cuts all open connections. Before it:
 * `/readyz` answers 503 for the drain delay, so a load balancer stops sending requests. Then the
 * server takes no new connections, and the requests in progress get time to finish. The limit is
 * the one of the API, because with `ZERODOT_API_PORT` this server also forwards its requests.
 */
export const drainOnClose: Plugin = {
  name: "zerodot:drain",
  configurePreviewServer(server) {
    const close = server.close.bind(server);
    server.close = async () => {
      Object.assign(globalThis, { zerodotDraining: true });
      await sleep(positive(process.env.ZERODOT_DRAIN_DELAY_MS, 0));
      const http = server.httpServer;
      const finished = new Promise<void>((resolve) => http.close(() => resolve()));
      // A connection that becomes idle now would stay open until its keep-alive time ends.
      const idle = setInterval(() => {
        if ("closeIdleConnections" in http) http.closeIdleConnections();
      }, 100);
      const limit = new AbortController();
      const wait = positive(process.env.ZERODOT_WEBHOOK_SYNC_TIMEOUT_MS, 30_000) + 5000;
      await Promise.race([finished, sleep(wait, undefined, { signal: limit.signal })]);
      limit.abort();
      clearInterval(idle);
      // Vite cuts what is still open, then closes the server again. It is closed already.
      await close().catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ERR_SERVER_NOT_RUNNING") throw error;
      });
    };
  },
};
