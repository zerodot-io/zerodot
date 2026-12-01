// SPDX-License-Identifier: AGPL-3.0-only
import { ExpressionError } from "./errors";
import { isPlainObject } from "./host";

let zones: Set<string> | undefined;

function knownZones(): Set<string> {
  if (!zones) {
    zones = new Set<string>();
    try {
      for (const name of Intl.supportedValuesOf("timeZone")) zones.add(name.toLowerCase());
    } catch {
      // An old runtime has no list. Only the fixed names work then.
    }
  }
  return zones;
}

/** A zone name that luxon may see: a known name, "utc", "local", or a fixed offset. */
export function checkZone(name: unknown): void {
  if (typeof name !== "string") return;
  const text = name.trim();
  const bad = () => {
    throw new ExpressionError(`"${name.slice(0, 40)}" is not a time zone`);
  };
  if (text.length === 0 || text.length > 64) bad();
  if (/^(utc|gmt|z|local|system)$/i.test(text)) return;
  if (/^(utc|gmt)?[+-]\d{1,2}(:?\d{2})?$/i.test(text)) return;
  if (/^etc\/gmt[+-]\d{1,2}$/i.test(text)) return;
  if (!knownZones().has(text.toLowerCase())) bad();
}

/** A language tag that Intl knows. The length is capped. */
export function checkLocale(name: unknown): void {
  if (name === undefined) return;
  if (typeof name !== "string" || name.length === 0 || name.length > 35) {
    throw new ExpressionError("The language code is not valid");
  }
  try {
    Intl.getCanonicalLocales(name);
  } catch {
    throw new ExpressionError(`"${name}" is not a language code`);
  }
}

const SIMPLE = /^[A-Za-z0-9-]{1,32}$/;

/** Checks the zone and locale values in an object that goes to luxon or Intl. */
function checkOptions(value: unknown, depth: number): void {
  if (depth > 3 || !isPlainObject(value)) return;
  for (const [key, item] of Object.entries(value)) {
    if (key === "zone" || key === "timeZone") {
      if (typeof item !== "string" && typeof item !== "number" && item !== undefined) {
        throw new ExpressionError("A zone is a text or a number");
      }
      checkZone(item);
    } else if (key === "locale") checkLocale(item);
    else if (key === "numberingSystem" || key === "outputCalendar" || key === "calendar") {
      if (item !== undefined && (typeof item !== "string" || !SIMPLE.test(item))) {
        throw new ExpressionError(`"${key}" is not valid`);
      }
    } else if (isPlainObject(item)) checkOptions(item, depth + 1);
  }
}

/** The arguments of a luxon method, before luxon sees them. */
export function checkLuxonArgs(method: string, args: unknown[]): void {
  if (method === "setZone" || method === "toZone") {
    if (typeof args[0] !== "string" && typeof args[0] !== "number") {
      throw new ExpressionError("A zone is a text or a number");
    }
    checkZone(args[0]);
  }
  if (method === "setLocale") checkLocale(args[0]);
  for (const arg of args) checkOptions(arg, 0);
}

const LOCALE_FIRST = new Set(["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]);
const LOCALE_CASE = new Set(["toLocaleLowerCase", "toLocaleUpperCase"]);

/** The locale arguments of a native method. */
export function checkNativeLocale(method: string, args: unknown[]): void {
  if (LOCALE_FIRST.has(method)) {
    checkLocale(args[0]);
    checkOptions(args[1], 0);
  } else if (LOCALE_CASE.has(method)) checkLocale(args[0]);
  else if (method === "localeCompare") {
    checkLocale(args[1]);
    checkOptions(args[2], 0);
  }
}
