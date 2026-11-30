// SPDX-License-Identifier: AGPL-3.0-only
import { m } from "../paraglide/messages.js";
import { getLocale, type Locale, locales, setLocale } from "../paraglide/runtime.js";
import { setUserLocaleFn } from "../server/locale-fns";

export { getLocale, type Locale, locales, m };

/** The name of a locale in its own language. Shown in the language picker. */
export function localeName(locale: Locale): string {
  switch (locale) {
    case "en":
      return m.language_name_en({}, { locale });
    case "es":
      return m.language_name_es({}, { locale });
    case "ta":
      return m.language_name_ta({}, { locale });
    case "hi":
      return m.language_name_hi({}, { locale });
    case "fr":
      return m.language_name_fr({}, { locale });
    case "de":
      return m.language_name_de({}, { locale });
    case "pt-BR":
      return m.language_name_pt_br({}, { locale });
  }
}

/**
 * Saves the locale for a signed-in user, then sets the cookie and reloads the page.
 * A signed-out visitor has only the cookie. The reload makes the server and the browser agree.
 */
export async function changeLocale(locale: Locale): Promise<void> {
  try {
    await setUserLocaleFn({ data: { locale } });
  } catch {
    // The cookie still holds the choice for this browser.
  }
  await setLocale(locale);
}

/** Call a message by key. Falls back to the key. */
export function msg(key: string): string {
  const fn = (m as unknown as Record<string, () => string>)[key];
  return typeof fn === "function" ? fn() : key;
}
