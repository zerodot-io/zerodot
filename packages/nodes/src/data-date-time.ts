// SPDX-License-Identifier: AGPL-3.0-only
import { defineNode } from "@zerodot/engine";
import { z } from "zod";
import { isRecord } from "./list-common";

const UNITS = ["seconds", "minutes", "hours", "days", "weeks", "months", "years"] as const;
type Unit = (typeof UNITS)[number];
const FIXED_MS: Partial<Record<Unit, number>> = {
  seconds: 1000,
  minutes: 60_000,
  hours: 3_600_000,
  days: 86_400_000,
  weeks: 604_800_000,
};

function parse(value: string): Date {
  const date =
    value === "" || value === "now"
      ? new Date()
      : new Date(/^\d+$/.test(value) ? Number(value) : value);
  if (Number.isNaN(date.getTime())) throw new Error(`Not a valid date: "${value}"`);
  return date;
}

function add(date: Date, amount: number, unit: Unit): Date {
  const fixed = FIXED_MS[unit];
  if (fixed) return new Date(date.getTime() + amount * fixed);
  const next = new Date(date);
  if (unit === "months") next.setUTCMonth(next.getUTCMonth() + amount);
  else next.setUTCFullYear(next.getUTCFullYear() + amount);
  return next;
}

function startOf(date: Date, unit: Unit): Date {
  const next = new Date(date);
  if (unit === "years") next.setUTCMonth(0, 1);
  if (unit === "months") next.setUTCDate(1);
  if (unit === "weeks") next.setUTCDate(next.getUTCDate() - ((next.getUTCDay() + 6) % 7));
  const levels: Unit[] = ["years", "months", "weeks", "days", "hours", "minutes", "seconds"];
  const at = levels.indexOf(unit);
  if (at >= 3) next.setUTCHours(0, 0, 0, 0);
  if (at >= 4) next.setUTCHours(date.getUTCHours(), 0, 0, 0);
  if (at >= 5) next.setUTCMinutes(date.getUTCMinutes(), 0, 0);
  if (at >= 6) next.setUTCSeconds(date.getUTCSeconds(), 0);
  if (at < 3) next.setUTCHours(0, 0, 0, 0);
  return next;
}

function roundUp(date: Date, unit: Unit): Date {
  const start = startOf(date, unit);
  if (start.getTime() === date.getTime()) return date;
  return add(start, 1, unit);
}

function diff(a: Date, b: Date, unit: Unit): number {
  const fixed = FIXED_MS[unit];
  if (fixed) return (b.getTime() - a.getTime()) / fixed;
  const months =
    (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  return unit === "months" ? months : months / 12;
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

interface DateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  ms: number;
  weekday: number;
}

function getDateParts(date: Date, tz: string): DateParts {
  if (tz === "UTC") {
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour: date.getUTCHours(),
      minute: date.getUTCMinutes(),
      second: date.getUTCSeconds(),
      ms: date.getUTCMilliseconds(),
      weekday: date.getUTCDay(),
    };
  }
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const year = get("year");
  const month = get("month");
  const day = get("day");
  return {
    year,
    month,
    day,
    hour: get("hour") % 24,
    minute: get("minute"),
    second: get("second"),
    ms: date.getUTCMilliseconds(),
    // The weekday of the date in `tz`, not of the machine's local date.
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
  };
}

/** Formats in UTC. Tokens: YYYY YY MMMM MM DD dddd HH mm ss SSS. */
function format(date: Date, pattern: string, tz?: string): string {
  const parts = tz ? getDateParts(date, tz) : undefined;
  const tokens: Record<string, string> = {
    YYYY: pad(parts?.year ?? date.getUTCFullYear(), 4),
    YY: pad((parts?.year ?? date.getUTCFullYear()) % 100),
    MMMM: MONTHS[(parts?.month ?? date.getUTCMonth() + 1) - 1] ?? "",
    MM: pad(parts?.month ?? date.getUTCMonth() + 1),
    DD: pad(parts?.day ?? date.getUTCDate()),
    dddd: DAYS[parts?.weekday ?? date.getUTCDay()] ?? "",
    HH: pad(parts?.hour ?? date.getUTCHours()),
    mm: pad(parts?.minute ?? date.getUTCMinutes()),
    ss: pad(parts?.second ?? date.getUTCSeconds()),
    SSS: pad(parts?.ms ?? date.getUTCMilliseconds(), 3),
  };
  return pattern.replace(/YYYY|YY|MMMM|MM|DD|dddd|HH|mm|ss|SSS/g, (t) => tokens[t] ?? t);
}

export default defineNode({
  type: "data.dateTime",
  usableAsTool: true,
  label: "Date & Time",
  description: "Manipulate date and time values",
  category: "data",
  actions: [
    { label: "Get the current date", config: { action: "now" } },
    { label: "Add time to a date", config: { action: "add" } },
    { label: "Subtract time from a date", config: { action: "subtract" } },
    { label: "Round a date to the start", config: { action: "startOf" } },
    { label: "Round a date up or down", config: { action: "round" } },
    { label: "Get the difference between dates", config: { action: "difference" } },
    { label: "Format a date", config: { action: "format" } },
    { label: "Extract part of a date", config: { action: "extract" } },
    { label: "Convert a date to a timestamp", config: { action: "toTimestamp" } },
  ],
  icon: "Calendar01Icon",
  config: z.object({
    action: z
      .enum([
        "now",
        "add",
        "subtract",
        "startOf",
        "round",
        "difference",
        "format",
        "extract",
        "toTimestamp",
      ])
      .default("format")
      .meta({
        title: "Action",
        labels: {
          now: "Get Current Date",
          add: "Add Time",
          subtract: "Subtract Time",
          startOf: "Round to Start",
          round: "Round Up or Down",
          difference: "Get Difference",
          format: "Format Date",
          extract: "Extract Part",
          toTimestamp: "To Timestamp",
        },
        hints: {
          now: "Get the date and time now",
          add: "Add an amount of time to a date",
          subtract: "Subtract an amount of time from a date",
          startOf: "Go to the start of the day, month, or other unit",
          round: "Round a date up or down to the nearest unit",
          difference: "Get the time between two dates",
          format: "Write a date in a pattern",
          extract: "Get a single numeric part of a date",
          toTimestamp: "Get the date as a number of milliseconds",
        },
      }),
    // A date text (ISO 8601), a number of milliseconds, or "now". Empty means now.
    date: z.string().default(""),
    // difference: the second date.
    other: z.string().default(""),
    amount: z.number().default(1),
    unit: z
      .enum(UNITS)
      .default("days")
      .meta({
        title: "Unit",
        labels: {
          seconds: "Seconds",
          minutes: "Minutes",
          hours: "Hours",
          days: "Days",
          weeks: "Weeks",
          months: "Months",
          years: "Years",
        },
      }),
    // format: the pattern. Times are UTC.
    pattern: z.string().default("YYYY-MM-DD HH:mm:ss"),
    outputField: z.string().min(1).default("result"),
    timezone: z.string().default("UTC").meta({
      title: "Timezone",
      option: true,
      description: "Timezone for the operation",
    }),
    includeInputFields: z.boolean().optional().meta({
      title: "Include Input Fields",
      option: true,
      description: "Include the input fields in the output along with the result",
    }),
    extract: z
      .enum(["year", "month", "day", "hour", "minute", "second", "weekday", "timestamp"])
      .default("year")
      .meta({
        title: "Extract",
        showWhen: { action: ["extract"] },
      }),
    roundMode: z
      .enum(["up", "down"])
      .default("down")
      .meta({
        title: "Round",
        showWhen: { action: ["round"] },
      }),
    formatPreset: z
      .enum(["iso", "locale", "custom"])
      .default("custom")
      .meta({
        title: "Format",
        showWhen: { action: ["format"] },
      }),
  }),
  defaultConfig: {
    action: "format",
    date: "{{ $input.date }}",
    other: "",
    amount: 1,
    unit: "days",
    pattern: "YYYY-MM-DD HH:mm:ss",
    outputField: "result",
    timezone: "UTC",
    includeInputFields: false,
    extract: "year",
    roundMode: "down",
    formatPreset: "custom",
  },
  ports: { in: ["in"], out: ["out"] },
  subtitle: (config) => (typeof config.action === "string" ? config.action : undefined),
  run: ({ config, input }) => {
    const date = parse(config.date);
    const tz = config.timezone || "UTC";
    let result: string | number;
    switch (config.action) {
      case "now":
        result = new Date().toISOString();
        break;
      case "add":
        result = add(date, config.amount, config.unit).toISOString();
        break;
      case "subtract":
        result = add(date, -config.amount, config.unit).toISOString();
        break;
      case "startOf":
        result = startOf(date, config.unit).toISOString();
        break;
      case "round":
        result = (
          config.roundMode === "up" ? roundUp(date, config.unit) : startOf(date, config.unit)
        ).toISOString();
        break;
      case "difference":
        result = diff(date, parse(config.other), config.unit);
        break;
      case "format": {
        if (config.formatPreset === "locale") {
          result = new Intl.DateTimeFormat("en-US", {
            timeZone: tz,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false,
          }).format(date);
        } else if (config.formatPreset === "iso") {
          result = format(date, "YYYY-MM-DDTHH:mm:ss", tz);
        } else {
          result = format(date, config.pattern, tz);
        }
        break;
      }
      case "extract": {
        if (config.extract === "timestamp") {
          result = date.getTime();
        } else {
          const parts = getDateParts(date, tz);
          result = parts[config.extract];
        }
        break;
      }
      case "toTimestamp":
        result = date.getTime();
        break;
    }
    const base = isRecord(input) ? input : {};
    // Configs saved before this option existed always merged the input fields, so a missing
    // value keeps that behavior. New nodes get includeInputFields: false from defaultConfig.
    if (config.includeInputFields ?? true) {
      return { port: "out", data: { ...base, [config.outputField]: result } };
    }
    return { port: "out", data: { [config.outputField]: result } };
  },
});
