// SPDX-License-Identifier: AGPL-3.0-only
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/readyz")({
  server: {
    handlers: {
      GET: async () => {
        const { readyResponse } = await import("@zerodot/server/readiness.server");
        return readyResponse();
      },
    },
  },
});
