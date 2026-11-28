// SPDX-License-Identifier: AGPL-3.0-only

import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { z } from "zod";
import { locales } from "../paraglide/runtime.js";

/** Only a locale from the list of supported locales is valid. */
const localeInput = z.object({ locale: z.enum(locales) });

/** The saved locale of the signed-in user, or undefined. The value is not checked here. */
export const savedLocaleFor = createServerOnlyFn(async (headers: Headers) => {
  const { sessionFor } = await import("@zerodot/server/session.server");
  const { session } = await sessionFor(headers);
  const saved: unknown = session?.user.locale;
  return typeof saved === "string" ? saved : undefined;
});

/**
 * Saves the language the signed-in user picked. A signed-out visitor has only the cookie,
 * so this does nothing for them. The server refuses a value that is not a supported locale.
 */
export const setUserLocaleFn = createServerFn({ method: "POST" })
  .validator(localeInput)
  .handler(async ({ data }) => {
    const { requireSession } = await import("./session.server");
    const { session, db } = await requireSession();
    if (!session) return { saved: false };
    const { setUserLocale } = await import("@zerodot/db");
    await setUserLocale(db, session.user.id, data.locale);
    return { saved: true };
  });
