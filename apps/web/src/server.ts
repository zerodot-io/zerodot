// SPDX-License-Identifier: AGPL-3.0-only
import { createStartHandler, defaultStreamHandler } from "@tanstack/react-start/server";
import { createServerEntry } from "@tanstack/react-start/server-entry";
import {
  cookieMaxAge,
  cookieName,
  defineCustomServerStrategy,
  getLocale,
} from "./paraglide/runtime.js";
import { paraglideMiddleware } from "./paraglide/server.js";
import { savedLocaleFor } from "./server/locale-fns";

const startHandler = createStartHandler({ handler: defaultStreamHandler });

// The locale order is: the saved locale of the signed-in user, then the cookie, then Accept-Language,
// then English. The strategy list is in vite.config.ts and in the "i18n" script of package.json.
// The database lookup runs only when the request has a session cookie. A value that is not a
// supported locale is ignored, so the next source decides.
defineCustomServerStrategy("custom-user", {
  getLocale: async (request) => {
    if (!request || !(request.headers.get("cookie") ?? "").includes("session_token")) {
      return undefined;
    }
    try {
      return await savedLocaleFor(request.headers);
    } catch {
      return undefined;
    }
  },
});

function localeCookieValue(request: Request): string | undefined {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === cookieName) return rest.join("=");
  }
  return undefined;
}

// The locale comes from the cookie, then Accept-Language, then English.
// The browser reads only the cookie. The cookie must match the locale of the server, or the
// browser hydrates with a different locale. The server sets the cookie on a first visit, and
// when the saved locale of the user differs from the cookie (for example on a new device).
async function withLocaleCookie(request: Request, response: Response): Promise<Response> {
  if (localeCookieValue(request) === getLocale()) return response;
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  const cookie = `${cookieName}=${getLocale()}; Path=/; Max-Age=${cookieMaxAge}; SameSite=Lax${secure}`;
  try {
    response.headers.append("Set-Cookie", cookie);
    return response;
  } catch {
    // The headers are read-only: copy the response.
    const copy = new Response(response.body, response);
    copy.headers.append("Set-Cookie", cookie);
    return copy;
  }
}

export default createServerEntry({
  // TanStack Router reads the original URL, so the handler gets the original request.
  fetch: (request, opts) =>
    paraglideMiddleware(request, async () =>
      withLocaleCookie(request, await startHandler(request, opts)),
    ),
});
