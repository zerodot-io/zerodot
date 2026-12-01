// SPDX-License-Identifier: AGPL-3.0-only
import jmespath from "jmespath";
import { DateTime, Duration, Interval, Settings } from "luxon";
import { guardData } from "./bounded";
import { ExpressionError } from "./errors";
import { isDate, isDateTime, isDuration, isInterval, stringify, toList } from "./extensions/util";
import {
  BLOCKED_KEYS,
  type Ctx,
  fn,
  HostFunction,
  type HostImpl,
  isDataObject,
  isPlainObject,
  MAX_SIZE,
  Namespace,
} from "./host";
import { SafeRegExp } from "./regex";
import { toData } from "./sanitize";
import { checkLuxonArgs } from "./validate";

type Native = (...args: unknown[]) => unknown;
const asRecord = (value: object) => value as unknown as Record<string, Native>;

/** Host functions that call the function of the same name on `target` (a class or namespace). */
function wrapped(target: object, names: string[], prefix: string): Record<string, HostFunction> {
  const out: Record<string, HostFunction> = {};
  for (const name of names) {
    const native = asRecord(target)[name];
    if (typeof native !== "function") continue;
    out[name] = fn(`${prefix}.${name}`, (args) => {
      checkLuxonArgs(name, args);
      return Reflect.apply(native, target, args);
    });
  }
  return out;
}

const constants = (target: object, names: string[]): Record<string, unknown> =>
  Object.fromEntries(names.map((name) => [name, (target as Record<string, unknown>)[name]]));

function newObject(entries: [string, unknown][]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of entries) {
    Object.defineProperty(out, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return out;
}

/** The entries of a plain object, a list or a text. Other values have none. */
function dataEntries(value: unknown, name: string): [string, unknown][] {
  if (value === null || value === undefined) throw new ExpressionError(`${name} needs an object`);
  if (typeof value === "string") return Array.from(value, (c, i) => [String(i), c]);
  if (!isDataObject(value)) return [];
  return Object.entries(value);
}

function guardSize(size: number, what: string): number {
  if (!Number.isFinite(size) || size < 0 || size > MAX_SIZE) {
    throw new ExpressionError(`${what} is too big`);
  }
  return size;
}

const MATH_FUNCTIONS = [
  "abs",
  "acos",
  "acosh",
  "asin",
  "asinh",
  "atan",
  "atan2",
  "atanh",
  "cbrt",
  "ceil",
  "clz32",
  "cos",
  "cosh",
  "exp",
  "expm1",
  "floor",
  "fround",
  "hypot",
  "imul",
  "log",
  "log10",
  "log1p",
  "log2",
  "max",
  "min",
  "pow",
  "random",
  "round",
  "sign",
  "sin",
  "sinh",
  "sqrt",
  "tan",
  "tanh",
  "trunc",
];
const MATH_CONSTANTS = ["E", "LN10", "LN2", "LOG10E", "LOG2E", "PI", "SQRT1_2", "SQRT2"];

const toNumberLike = (value: unknown): number => {
  if (typeof value === "string" && value.trim() === "") return 0;
  return Number(typeof value === "object" && value !== null ? Number.NaN : value);
};

/** A copy of the data for jmespath. Host objects and functions are not in it. */
const jsonLike = (value: unknown, depth = 0): unknown => {
  if (depth === 0) guardData(value);
  if (depth > 100) throw new ExpressionError("The data is nested too deep");
  if (isDateTime(value)) return value.toISO();
  if (isDate(value)) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (Array.isArray(value)) return value.map((item) => jsonLike(item, depth + 1));
  if (isPlainObject(value)) {
    const out = Object.create(null) as Record<string, unknown>;
    for (const [key, item] of Object.entries(value)) out[key] = jsonLike(item, depth + 1);
    return out;
  }
  if (value === null || typeof value !== "object") {
    return typeof value === "function" || typeof value === "symbol" ? null : value;
  }
  return null;
};

const isEmptyValue = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === "" ||
  (Array.isArray(value) && value.length === 0) ||
  (isPlainObject(value) && Object.keys(value).length === 0);

const MATH = new Namespace("Math", {
  ...wrapped(Math, MATH_FUNCTIONS, "Math"),
  ...constants(Math, MATH_CONSTANTS),
});

const JSON_NS = new Namespace("JSON", {
  parse: fn("JSON.parse", (args, ctx) => {
    if (typeof args[0] !== "string") throw new ExpressionError("JSON.parse needs text");
    ctx.charge(args[0].length >> 6);
    return ctx.ownDeep(JSON.parse(args[0]) as unknown);
  }),
  stringify: fn("JSON.stringify", (args, ctx) => {
    const replacer = args[1];
    const space = args[2] as string | number | undefined;
    const list = Array.isArray(replacer) ? (replacer as (string | number)[]) : undefined;
    const callback =
      typeof replacer === "function" || replacer instanceof HostFunction ? replacer : undefined;
    // Dates become text and a function or host object is an error, before JSON sees the value.
    const data = toData(args[0], "throw", "json", (n) => ctx.charge(n));
    const text =
      callback !== undefined
        ? JSON.stringify(
            data,
            (key: string, value: unknown) => ctx.call(callback, [key, value]),
            space,
          )
        : JSON.stringify(data, list, space);
    ctx.charge((text?.length ?? 0) >> 6);
    return text;
  }),
});

const OBJECT = new Namespace(
  "Object",
  {
    keys: fn("Object.keys", (args, ctx) =>
      ctx.own(dataEntries(args[0], "Object.keys").map(([k]) => k)),
    ),
    values: fn("Object.values", (args, ctx) =>
      ctx.own(dataEntries(args[0], "Object.values").map(([, v]) => v)),
    ),
    entries: fn("Object.entries", (args, ctx) =>
      ctx.own(dataEntries(args[0], "Object.entries").map((entry) => ctx.own(entry))),
    ),
    assign: fn("Object.assign", (args, ctx) => {
      const [target, ...sources] = args;
      if (!isDataObject(target) || Array.isArray(target) || !ctx.isOwned(target)) {
        throw new ExpressionError(
          "Object.assign can change only an object made in the expression. Use { ...a, ...b }",
        );
      }
      for (const source of sources) {
        if (source === null || source === undefined) continue;
        for (const [key, value] of dataEntries(source, "Object.assign")) {
          if (BLOCKED_KEYS.has(key)) continue;
          Object.defineProperty(target, key, {
            value,
            writable: true,
            enumerable: true,
            configurable: true,
          });
        }
      }
      return target;
    }),
    fromEntries: fn("Object.fromEntries", (args, ctx) => {
      const out: [string, unknown][] = [];
      for (const entry of toList(args[0])) {
        if (!Array.isArray(entry)) throw new ExpressionError("Object.fromEntries needs pairs");
        out.push([String(entry[0]), entry[1]]);
      }
      return ctx.own(newObject(out));
    }),
    hasOwn: fn("Object.hasOwn", (args) => {
      return isDataObject(args[0]) && Object.hasOwn(args[0], String(args[1]));
    }),
    is: fn("Object.is", (args) => Object.is(args[0], args[1])),
  },
  {
    call: (args, ctx) => (isPlainObject(args[0]) || Array.isArray(args[0]) ? args[0] : ctx.own({})),
    construct: (_args, ctx) => ctx.own({}),
    instanceOf: (value) => value !== null && typeof value === "object" && !Array.isArray(value),
  },
);

const ARRAY = new Namespace(
  "Array",
  {
    isArray: fn("Array.isArray", (args) => Array.isArray(args[0])),
    of: fn("Array.of", (args, ctx) => ctx.own([...args])),
    from: fn("Array.from", (args, ctx) => {
      const [source, mapper] = args;
      let list: unknown[];
      if (isPlainObject(source) && typeof source.length === "number") {
        list = Array.from({ length: guardSize(source.length, "The list") }, (_, i) =>
          Object.hasOwn(source, i) ? source[i] : undefined,
        );
      } else list = toList(source, "iterable");
      ctx.charge(list.length >> 6);
      if (mapper !== undefined) list = list.map((item, index) => ctx.call(mapper, [item, index]));
      return ctx.own(list);
    }),
  },
  {
    call: (args, ctx) => makeArray(args, ctx),
    construct: (args, ctx) => makeArray(args, ctx),
    instanceOf: Array.isArray,
  },
);

function makeArray(args: unknown[], ctx: Ctx): unknown[] {
  if (args.length === 1 && typeof args[0] === "number") {
    return ctx.own(new Array<unknown>(guardSize(args[0], "The list")).fill(undefined));
  }
  return ctx.own([...args]);
}

const NUMBER = new Namespace(
  "Number",
  {
    isInteger: fn("Number.isInteger", (args) => Number.isInteger(args[0])),
    isFinite: fn("Number.isFinite", (args) => Number.isFinite(args[0])),
    isNaN: fn("Number.isNaN", (args) => Number.isNaN(args[0])),
    isSafeInteger: fn("Number.isSafeInteger", (args) => Number.isSafeInteger(args[0])),
    parseFloat: fn("Number.parseFloat", (args) => Number.parseFloat(String(args[0]))),
    parseInt: fn("Number.parseInt", (args) =>
      Number.parseInt(String(args[0]), args[1] as number | undefined),
    ),
    ...constants(Number, [
      "MAX_SAFE_INTEGER",
      "MIN_SAFE_INTEGER",
      "EPSILON",
      "MAX_VALUE",
      "MIN_VALUE",
      "POSITIVE_INFINITY",
      "NEGATIVE_INFINITY",
      "NaN",
    ]),
  },
  { call: (args) => (args.length === 0 ? 0 : toNumberLike(args[0])) },
);

const STRING = new Namespace(
  "String",
  {
    fromCharCode: fn("String.fromCharCode", (args) => String.fromCharCode(...(args as number[]))),
    fromCodePoint: fn("String.fromCodePoint", (args) =>
      String.fromCodePoint(...(args as number[])),
    ),
  },
  { call: (args) => (args.length === 0 ? "" : stringify(args[0])) },
);

const BOOLEAN = new Namespace("Boolean", {}, { call: (args) => Boolean(args[0]) });

function makeDate(args: unknown[]): Date {
  if (args.length === 0) return new Date(Settings.now());
  if (args.length === 1) {
    const [value] = args;
    if (isDateTime(value)) return value.toJSDate();
    if (typeof value === "string" || typeof value === "number") return new Date(value);
    if (isDate(value)) return new Date(value.getTime());
    throw new ExpressionError("Date needs a number, text or date");
  }
  const parts = args.map(Number) as [number, number, ...number[]];
  return new Date(...(parts as [number, number]));
}

const DATE = new Namespace(
  "Date",
  {
    now: fn("Date.now", () => Settings.now()),
    parse: fn("Date.parse", (args) => Date.parse(String(args[0]))),
    UTC: fn("Date.UTC", (args) => Date.UTC(...(args.map(Number) as [number]))),
  },
  {
    call: () => new Date(Settings.now()).toString(),
    construct: (args, ctx) => ctx.own(makeDate(args)),
    instanceOf: isDate,
  },
);

const presets = (cls: object): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const name of Object.getOwnPropertyNames(cls)) {
    if (/^[A-Z][A-Z0-9_]+$/.test(name)) out[name] = (cls as Record<string, unknown>)[name];
  }
  return out;
};

const DATETIME = new Namespace(
  "DateTime",
  {
    ...wrapped(
      DateTime,
      [
        "now",
        "local",
        "utc",
        "fromJSDate",
        "fromMillis",
        "fromSeconds",
        "fromObject",
        "fromISO",
        "fromRFC2822",
        "fromHTTP",
        "fromFormat",
        "fromSQL",
        "max",
        "min",
        "isDateTime",
        "invalid",
        "expandFormat",
      ],
      "DateTime",
    ),
    ...presets(DateTime),
  },
  { instanceOf: isDateTime },
);

const DURATION = new Namespace(
  "Duration",
  wrapped(
    Duration,
    ["fromMillis", "fromObject", "fromISO", "fromISOTime", "isDuration", "invalid"],
    "Duration",
  ),
  { instanceOf: isDuration },
);

const INTERVAL = new Namespace(
  "Interval",
  wrapped(
    Interval,
    ["fromDateTimes", "after", "before", "fromISO", "isInterval", "merge", "xor", "invalid"],
    "Interval",
  ),
  { instanceOf: isInterval },
);

const MAP = new Namespace(
  "Map",
  {},
  {
    construct: (args, ctx) => {
      const map = new Map<unknown, unknown>();
      if (args[0] !== undefined && args[0] !== null) {
        for (const entry of toList(args[0])) {
          if (!Array.isArray(entry)) throw new ExpressionError("Map needs a list of pairs");
          map.set(entry[0], entry[1]);
        }
      }
      return ctx.own(map);
    },
    instanceOf: (value) => value instanceof Map,
  },
);

const SET = new Namespace(
  "Set",
  {},
  {
    construct: (args, ctx) =>
      ctx.own(new Set(args[0] === undefined || args[0] === null ? [] : toList(args[0]))),
    instanceOf: (value) => value instanceof Set,
  },
);

const makeRegExp: HostImpl = (args, ctx) => {
  const [pattern, flags] = args;
  const source = pattern instanceof SafeRegExp ? pattern.source : String(pattern ?? "(?:)");
  const given =
    typeof flags === "string" ? flags : pattern instanceof SafeRegExp ? pattern.flags : "";
  return ctx.own(new SafeRegExp(source, given));
};

const REGEXP = new Namespace(
  "RegExp",
  {},
  { call: makeRegExp, construct: makeRegExp, instanceOf: (value) => value instanceof SafeRegExp },
);

const makeError: HostImpl = (args, ctx) =>
  ctx.own(new Error(args[0] === undefined ? "" : String(args[0])));
const ERROR = new Namespace(
  "Error",
  {},
  { call: makeError, construct: makeError, instanceOf: (value) => value instanceof Error },
);

const plainFns: Record<string, HostFunction> = {
  parseInt: fn("parseInt", (args) =>
    Number.parseInt(String(args[0]), args[1] as number | undefined),
  ),
  parseFloat: fn("parseFloat", (args) => Number.parseFloat(String(args[0]))),
  isNaN: fn("isNaN", (args) => Number.isNaN(toNumberLike(args[0]))),
  isFinite: fn("isFinite", (args) => Number.isFinite(toNumberLike(args[0]))),
  encodeURIComponent: fn("encodeURIComponent", (args) => encodeURIComponent(stringify(args[0]))),
  decodeURIComponent: fn("decodeURIComponent", (args) => decodeURIComponent(stringify(args[0]))),
  encodeURI: fn("encodeURI", (args) => encodeURI(stringify(args[0]))),
  decodeURI: fn("decodeURI", (args) => decodeURI(stringify(args[0]))),
  btoa: fn("btoa", (args) => btoa(stringify(args[0]))),
  atob: fn("atob", (args) => atob(stringify(args[0]))),
};

function numberList(args: unknown[], ctx: Ctx): number[] {
  const [start, end] = args;
  if (typeof start !== "number" || typeof end !== "number") {
    throw new ExpressionError("numberList needs two numbers");
  }
  const step = start <= end ? 1 : -1;
  const out: number[] = [];
  guardSize(Math.abs(end - start) + 1, "The list");
  for (let n = start; step === 1 ? n <= end : n >= end; n += step) out.push(n);
  return ctx.own(out);
}

const numbersOf = (args: unknown[]): number[] => {
  const list = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
  return list.map((item) => {
    if (typeof item !== "number") throw new ExpressionError("This needs numbers");
    return item;
  });
};

const helpers: Record<string, HostFunction> = {
  $if: fn("$if", (args) => (args[0] ? args[1] : args[2])),
  $ifEmpty: fn("$ifEmpty", (args) => (isEmptyValue(args[0]) ? args[1] : args[0])),
  $max: fn("$max", (args) => Math.max(...numbersOf(args))),
  $min: fn("$min", (args) => Math.min(...numbersOf(args))),
  $jmespath: fn("$jmespath", (args) => {
    if (typeof args[1] !== "string") throw new ExpressionError("$jmespath needs a text query");
    try {
      return jmespath.search(jsonLike(args[0]) as never, args[1]) as unknown;
    } catch (error) {
      throw new ExpressionError(
        `$jmespath: ${error instanceof Error ? error.message : "bad query"}`,
      );
    }
  }),
  numberList: fn("numberList", numberList),
  $numberList: fn("$numberList", numberList),
};

/** Names an expression can read when no scope value or local has them. */
export const GLOBALS: Record<string, unknown> = {
  Math: MATH,
  JSON: JSON_NS,
  Object: OBJECT,
  Array: ARRAY,
  Number: NUMBER,
  String: STRING,
  Boolean: BOOLEAN,
  Date: DATE,
  DateTime: DATETIME,
  Duration: DURATION,
  Interval: INTERVAL,
  Map: MAP,
  Set: SET,
  RegExp: REGEXP,
  Error: ERROR,
  NaN: Number.NaN,
  Infinity: Number.POSITIVE_INFINITY,
  ...plainFns,
  ...helpers,
};

/** Names that exist in other tools and are not available here. */
export const UNAVAILABLE = new Set([
  "$secrets",
  "$response",
  "$request",
  "$pageCount",
  "$position",
  "$items",
]);
Object.freeze(GLOBALS);
