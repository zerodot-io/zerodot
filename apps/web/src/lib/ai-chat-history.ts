// SPDX-License-Identifier: AGPL-3.0-only
import { isTextUIPart, type UIMessage } from "ai";

const ACTIVE_KEY_PREFIX = "zerodot:ai-active-chat:";
const MAX_TITLE_LENGTH = 60;

export function deriveThreadTitle(messages: UIMessage[], fallback = "New chat"): string {
  for (const msg of messages) {
    if (msg.role !== "user") continue;
    const text = msg.parts
      .filter(isTextUIPart)
      .map((part) => part.text)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) continue;
    return text.length > MAX_TITLE_LENGTH ? `${text.slice(0, MAX_TITLE_LENGTH - 1)}…` : text;
  }
  return fallback;
}

export function readActiveThreadId(projectSlug: string): string | null {
  try {
    return localStorage.getItem(`${ACTIVE_KEY_PREFIX}${projectSlug}`);
  } catch {
    return null;
  }
}

export function saveActiveThreadId(projectSlug: string, id: string) {
  try {
    localStorage.setItem(`${ACTIVE_KEY_PREFIX}${projectSlug}`, id);
  } catch {
    // storage blocked
  }
}
