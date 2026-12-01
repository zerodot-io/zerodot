// UI state cookies. The server reads them to render the saved state on first paint.
// Safe to import on server and client: no client-only code runs at import time.
export const AI_OPEN_COOKIE = "zerodot-ai-open";
export const AI_WIDTH_COOKIE = "zerodot-ai-width";
export const SIDEBAR_HIDDEN_COOKIE = "zerodot-sidebar-hidden";

const ONE_YEAR = 31536000;

export function writeCookie(name: string, value: string) {
  try {
    // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is not in every browser
    document.cookie = `${name}=${value}; path=/; max-age=${ONE_YEAR}; samesite=lax`;
  } catch {
    // cookies blocked
  }
}
