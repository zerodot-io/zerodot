// SPDX-License-Identifier: AGPL-3.0-only
import { DateTime, Duration, Interval } from "luxon";
import { safeJson } from "../bounded";
import { ExpressionError } from "../errors";
import type { Ctx } from "../host";

/** A method of a value type. `recv` is the value, `args` are the arguments of the call. */
export type Method<R> = (recv: R, args: unknown[], ctx: Ctx) => unknown;
export type MethodTable<R> = Record<string, Method<R>>;

export const has = (table: object, key: string): boolean => Object.hasOwn(table, key);

export const isDateTime = (value: unknown): value is DateTime => DateTime.isDateTime(value);
export const isDuration = (value: unknown): value is Duration => Duration.isDuration(value);
export const isInterval = (value: unknown): value is Interval => Interval.isInterval(value);
export const isDate = (value: unknown): value is Date => value instanceof Date;

/** Text for a value, used by `+` with text, template strings and `{{ }}` in a text. */
export function stringify(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined) return "";
  if (isDateTime(value)) return value.toISO() ?? "";
  if (isDate(value)) return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
  if (typeof value === "object") return safeJson(value);
  return String(value);
}

export function describe(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "list";
  if (isDateTime(value)) return "DateTime";
  return typeof value === "object" ? "object" : typeof value;
}

export function textArg(args: unknown[], index: number, fallback: string, name: string): string {
  const value = args[index];
  if (value === undefined) return fallback;
  if (typeof value !== "string") {
    throw new ExpressionError(`${name}: argument ${index + 1} must be text`);
  }
  return value;
}

export function numberArg(args: unknown[], index: number, fallback: number, name: string): number {
  const value = args[index];
  if (value === undefined) return fallback;
  if (typeof value !== "number") {
    throw new ExpressionError(`${name}: argument ${index + 1} must be a number`);
  }
  return value;
}

/** A key to compare values that can be objects. */
export function identity(value: unknown): string {
  if (value !== null && typeof value === "object") return `o:${safeJson(value)}`;
  return `${typeof value}:${String(value)}`;
}

export function toDateTimeValue(value: unknown, name: string): DateTime {
  if (isDateTime(value)) return value;
  if (isDate(value)) return DateTime.fromJSDate(value);
  if (typeof value === "string") {
    const parsed = parseDateText(value);
    if (parsed) return parsed;
  }
  if (typeof value === "number") return DateTime.fromMillis(value);
  throw new ExpressionError(`${name}: needs a date`);
}

/** A date from text: ISO 8601, HTTP, RFC 2822, SQL, or Unix milliseconds. */
export function parseDateText(text: string): DateTime | undefined {
  const trimmed = text.trim();
  const tries = [
    () => DateTime.fromISO(trimmed, { setZone: true }),
    () => DateTime.fromHTTP(trimmed, { setZone: true }),
    () => DateTime.fromRFC2822(trimmed, { setZone: true }),
    () => DateTime.fromSQL(trimmed, { setZone: true }),
    // Up to 10 digits are seconds, more are milliseconds.
    () =>
      /^-?\d+$/.test(trimmed)
        ? trimmed.replace("-", "").length <= 10
          ? DateTime.fromSeconds(Number(trimmed))
          : DateTime.fromMillis(Number(trimmed))
        : DateTime.invalid("no"),
    // Forms such as "01/02/2024" and "Jan 2, 2024".
    () => {
      const ms = trimmed.length < 100 ? Date.parse(trimmed) : Number.NaN;
      return Number.isNaN(ms) ? DateTime.invalid("no") : DateTime.fromMillis(ms);
    },
  ];
  for (const attempt of tries) {
    const result = attempt();
    if (result.isValid) return result;
  }
  return undefined;
}

/** The values of a list, text, Map or Set as a new list. */
export function toList(value: unknown, what = "a list"): unknown[] {
  if (Array.isArray(value)) return value.slice();
  if (typeof value === "string") return Array.from(value);
  if (value instanceof Map) return Array.from(value.entries(), ([k, v]) => [k, v]);
  if (value instanceof Set) return Array.from(value.values());
  throw new ExpressionError(`${describe(value)} is not ${what}`);
}
