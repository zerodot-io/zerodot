// SPDX-License-Identifier: AGPL-3.0-only
import { DateTime, type DateTimeUnit, type DurationLikeObject } from "luxon";
import { ExpressionError } from "../errors";
import { isPlainObject } from "../host";
import { isDateTime, type MethodTable, textArg, toDateTimeValue } from "./util";

/** Plain read-only properties of a DateTime. */
export const DATETIME_PROPS = new Set([
  "year",
  "month",
  "day",
  "hour",
  "minute",
  "second",
  "millisecond",
  "weekYear",
  "weekNumber",
  "weekday",
  "ordinal",
  "quarter",
  "zone",
  "zoneName",
  "offset",
  "offsetNameShort",
  "offsetNameLong",
  "isOffsetFixed",
  "isInDST",
  "isInLeapYear",
  "daysInMonth",
  "daysInYear",
  "weeksInWeekYear",
  "monthLong",
  "monthShort",
  "weekdayLong",
  "weekdayShort",
  "locale",
  "numberingSystem",
  "outputCalendar",
  "isValid",
  "invalidReason",
  "invalidExplanation",
]);

/** Luxon methods of a DateTime that need no change. */
export const DATETIME_NATIVE = new Set([
  "toISO",
  "toISODate",
  "toISOTime",
  "toISOWeekDate",
  "toFormat",
  "toLocaleString",
  "toLocaleParts",
  "toMillis",
  "toSeconds",
  "toUnixInteger",
  "toRelative",
  "toRelativeCalendar",
  "toSQL",
  "toSQLDate",
  "toSQLTime",
  "toHTTP",
  "toRFC2822",
  "toJSON",
  "toJSDate",
  "toObject",
  "toLocal",
  "toUTC",
  "toZone",
  "setZone",
  "setLocale",
  "reconfigure",
  "set",
  "startOf",
  "endOf",
  "diff",
  "diffNow",
  "until",
  "hasSame",
  "equals",
  "valueOf",
  "get",
  "toBSON",
  "toString",
  "toLocal",
  "getPossibleOffsets",
  "startOf",
]);

const UNITS: Record<string, keyof DurationLikeObject> = {
  year: "years",
  years: "years",
  quarter: "quarters",
  quarters: "quarters",
  month: "months",
  months: "months",
  week: "weeks",
  weeks: "weeks",
  day: "days",
  days: "days",
  hour: "hours",
  hours: "hours",
  minute: "minutes",
  minutes: "minutes",
  second: "seconds",
  seconds: "seconds",
  millisecond: "milliseconds",
  milliseconds: "milliseconds",
};

function unitOf(value: unknown, name: string): keyof DurationLikeObject {
  const text = typeof value === "string" ? value : "";
  const unit = Object.hasOwn(UNITS, text) ? UNITS[text] : undefined;
  if (!unit) throw new ExpressionError(`${name}: unknown unit ${JSON.stringify(value)}`);
  return unit;
}

function shift(dt: DateTime, args: unknown[], sign: 1 | -1, name: string): DateTime {
  const first = args[0];
  if (isPlainObject(first)) {
    const duration: DurationLikeObject = {};
    for (const [key, value] of Object.entries(first)) {
      if (typeof value !== "number") throw new ExpressionError(`${name}: ${key} must be a number`);
      duration[unitOf(key, name)] = value;
    }
    return sign === 1 ? dt.plus(duration) : dt.minus(duration);
  }
  if (typeof first !== "number") throw new ExpressionError(`${name} needs a number or an object`);
  const unit = unitOf(args[1] ?? "milliseconds", name);
  return sign === 1 ? dt.plus({ [unit]: first }) : dt.minus({ [unit]: first });
}

const other = (value: unknown, name: string) => toDateTimeValue(value, name);

export const dateTimeMethods: MethodTable<DateTime> = {
  diffTo: (dt, args) => {
    const unit = unitOf(args[1] ?? "days", "diffTo");
    return dt.diff(other(args[0], "diffTo"), unit).get(unit);
  },
  diffToNow: (dt, args) => {
    const unit = unitOf(args[0] ?? "days", "diffToNow");
    return dt.diffNow(unit).get(unit);
  },
  extract: (dt, args) => {
    const unit = textArg(args, 0, "weeknumber", "extract").toLowerCase();
    switch (unit) {
      case "year":
      case "years":
        return dt.year;
      case "quarter":
        return dt.quarter;
      case "month":
      case "months":
        return dt.month;
      case "week":
      case "weeks":
      case "weeknumber":
        return dt.weekNumber;
      case "day":
      case "days":
        return dt.day;
      case "hour":
      case "hours":
        return dt.hour;
      case "minute":
      case "minutes":
        return dt.minute;
      case "second":
      case "seconds":
        return dt.second;
      case "millisecond":
      case "milliseconds":
        return dt.millisecond;
      case "yeardaynumber":
        return dt.ordinal;
      default:
        throw new ExpressionError(`extract: unknown unit "${unit}"`);
    }
  },
  format: (dt, args) => dt.toFormat(textArg(args, 0, "", "format")),
  isBetween: (dt, args) => {
    const a = other(args[0], "isBetween").toMillis();
    const b = other(args[1], "isBetween").toMillis();
    const ms = dt.toMillis();
    return ms > Math.min(a, b) && ms < Math.max(a, b);
  },
  isEmpty: () => false,
  isNotEmpty: () => true,
  minus: (dt, args) => shift(dt, args, -1, "minus"),
  plus: (dt, args) => shift(dt, args, 1, "plus"),
  toDateTime: (dt) => dt,
  endOf: (dt, args) => dt.endOf(unitArg(args)),
  startOf: (dt, args) => dt.startOf(unitArg(args)),
  hasSame: (dt, args) => dt.hasSame(other(args[0], "hasSame"), unitArg(args.slice(1))),
  equals: (dt, args) => isDateTime(args[0]) && dt.equals(args[0]),
  toRelative: (dt, args) => dt.toRelative(isPlainObject(args[0]) ? args[0] : undefined),
};

function unitArg(args: unknown[]): DateTimeUnit {
  const text = typeof args[0] === "string" ? args[0] : "";
  const unit = text.endsWith("s") ? text.slice(0, -1) : text;
  const allowed = [
    "year",
    "quarter",
    "month",
    "week",
    "day",
    "hour",
    "minute",
    "second",
    "millisecond",
  ];
  if (!allowed.includes(unit)) throw new ExpressionError(`Unknown unit ${JSON.stringify(args[0])}`);
  return unit as DateTimeUnit;
}

export const dateMethods: MethodTable<Date> = {
  toDateTime: (d) => DateTime.fromJSDate(d),
};

export const DURATION_PROPS = new Set([
  "years",
  "quarters",
  "months",
  "weeks",
  "days",
  "hours",
  "minutes",
  "seconds",
  "milliseconds",
  "isValid",
  "locale",
]);
export const DURATION_METHODS = new Set([
  "as",
  "get",
  "shiftTo",
  "shiftToAll",
  "toObject",
  "toISO",
  "toHuman",
  "toMillis",
  "toFormat",
  "toJSON",
  "toString",
  "plus",
  "minus",
  "negate",
  "normalize",
  "rescale",
  "equals",
  "valueOf",
  "mapUnits",
  "reconfigure",
  "toISOTime",
]);
export const INTERVAL_PROPS = new Set(["start", "end", "isValid", "invalidReason"]);
export const INTERVAL_METHODS = new Set([
  "length",
  "count",
  "toDuration",
  "hasSame",
  "isEmpty",
  "isAfter",
  "isBefore",
  "contains",
  "set",
  "overlaps",
  "abutsStart",
  "abutsEnd",
  "engulfs",
  "equals",
  "intersection",
  "union",
  "difference",
  "toString",
  "toISO",
  "toISODate",
  "toISOTime",
  "toFormat",
  "toJSON",
  "mapEndpoints",
]);
