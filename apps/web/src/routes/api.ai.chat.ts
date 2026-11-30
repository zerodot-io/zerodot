// SPDX-License-Identifier: AGPL-3.0-only
import { createFileRoute } from "@tanstack/react-router";

/** Streaming & resumable background AI chat endpoint powered by Vercel AI SDK and zerodot's MCP tools. */
export const Route = createFileRoute("/api/ai/chat")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { handleAiChatResume } = await import("@zerodot/server/ai-chat.server");
        return handleAiChatResume(request);
      },
      POST: async ({ request }) => {
        const { handleAiChat } = await import("@zerodot/server/ai-chat.server");
        return handleAiChat(request);
      },
      DELETE: async ({ request }) => {
        const { handleAiChatStop } = await import("@zerodot/server/ai-chat.server");
        return handleAiChatStop(request);
      },
    },
  },
});
