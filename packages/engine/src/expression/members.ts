// SPDX-License-Identifier: AGPL-3.0-only
import { type DateTime, type Duration, type Interval, Zone } from "luxon";
import { ExpressionError } from "./errors";
import { arrayMethods, FRESH_ARRAY_METHODS } from "./extensions/array";
import {
  DATETIME_NATIVE,
  DATETIME_PROPS,
  DURATION_METHODS,
  DURATION_PROPS,
  dateMethods,
  dateTimeMethods,
  INTERVAL_METHODS,
  INTERVAL_PROPS,
} from "./extensions/date";
import { booleanMethods, numberMethods } from "./extensions/number";
import { FRESH_OBJECT_METHODS, objectMethods } from "./extensions/object";
import { stringMethods } from "./extensions/string";
import {
  describe,
  has,
  isDate,
  isDateTime,
  isDuration,
  isInterval,
  type Method,
  type MethodTable,
  stringify,
} from "./extensions/util";
import {
  BLOCKED_KEYS,
  type Ctx,
  HostFunction,
  HostObject,
  isPlainObject,
  MAX_SIZE,
  Namespace,
  StrictRecord,
  Tainted,
  untainted,
} from "./host";
import { matchArray, regexReplace, regexSplit, SafeRegExp } from "./regex";
import { checkLuxonArgs, checkNativeLocale } from "./validate";

type Native = (...args: unknown[]) => unknown;

/** A native type: the methods that an expression may call and what they do. */
type NativeSpec = {
  proto: object;
  /** Methods that do not change the value. */
  pure: string[];
  /** Methods that change the value. Only a value made in the expression may use them. */
  mutating?: string[];
  /** Methods whose result list is new, so the expression may change it. */
  fresh?: string[];
  /** Methods that give an iterator. The result is a list. */
  iterators?: string[];
};

const SPECS = {
  string: {
    proto: String.prototype,
    pure: [
      "at",
      "charAt",
      "charCodeAt",
      "codePointAt",
      "endsWith",
      "includes",
      "indexOf",
      "lastIndexOf",
      "localeCompare",
      "match",
      "matchAll",
      "normalize",
      "padEnd",
      "padStart",
      "repeat",
      "replace",
      "replaceAll",
      "search",
      "slice",
      "split",
      "startsWith",
      "substring",
      "substr",
      "toLocaleLowerCase",
      "toLocaleUpperCase",
      "toLowerCase",
      "toUpperCase",
      "trim",
      "trimStart",
      "trimEnd",
      "valueOf",
      "isWellFormed",
      "toWellFormed",
    ],
    fresh: ["split", "match", "matchAll"],
    iterators: ["matchAll"],
  },
  number: {
    proto: Number.prototype,
    pure: ["toFixed", "toExponential", "toPrecision", "toLocaleString", "valueOf"],
  },
  boolean: { proto: Boolean.prototype, pure: ["valueOf"] },
  array: {
    proto: Array.prototype,
    pure: [
      "at",
      "concat",
      "entries",
      "every",
      "filter",
      "find",
      "findIndex",
      "findLast",
      "findLastIndex",
      "flat",
      "flatMap",
      "forEach",
      "includes",
      "indexOf",
      "join",
      "keys",
      "lastIndexOf",
      "map",
      "reduce",
      "reduceRight",
      "slice",
      "some",
      "toLocaleString",
      "toReversed",
      "toSorted",
      "toSpliced",
      "values",
      "with",
    ],
    mutating: ["fill", "pop", "push", "shift", "unshift", "splice", "copyWithin"],
    fresh: [
      "concat",
      "entries",
      "filter",
      "flat",
      "flatMap",
      "keys",
      "map",
      "slice",
      "toReversed",
      "toSorted",
      "toSpliced",
      "values",
      "with",
    ],
    iterators: ["entries", "keys", "values"],
  },
  date: {
    proto: Date.prototype,
    pure: [
      "getDate",
      "getDay",
      "getFullYear",
      "getHours",
      "getMilliseconds",
      "getMinutes",
      "getMonth",
      "getSeconds",
      "getTime",
      "getTimezoneOffset",
      "getUTCDate",
      "getUTCDay",
      "getUTCFullYear",
      "getUTCHours",
      "getUTCMilliseconds",
      "getUTCMinutes",
      "getUTCMonth",
      "getUTCSeconds",
      "toDateString",
      "toISOString",
      "toJSON",
      "toLocaleDateString",
      "toLocaleString",
      "toLocaleTimeString",
      "toString",
      "toTimeString",
      "toUTCString",
      "valueOf",
    ],
    mutating: [
      "setDate",
      "setFullYear",
      "setHours",
      "setMilliseconds",
      "setMinutes",
      "setMonth",
      "setSeconds",
      "setTime",
      "setUTCDate",
      "setUTCFullYear",
      "setUTCHours",
      "setUTCMilliseconds",
      "setUTCMinutes",
      "setUTCMonth",
      "setUTCSeconds",
    ],
  },
  map: {
    proto: Map.prototype,
    pure: ["get", "has", "forEach", "keys", "values", "entries"],
    mutating: ["set", "delete", "clear"],
    fresh: ["keys", "values", "entries"],
    iterators: ["keys", "values", "entries"],
  },
  set: {
    proto: Set.prototype,
    pure: ["has", "forEach", "keys", "values", "entries"],
    mutating: ["add", "delete", "clear"],
    fresh: ["keys", "values", "entries"],
    iterators: ["keys", "values", "entries"],
  },
  error: { proto: Error.prototype, pure: ["toString"] },
} satisfies Record<string, NativeSpec>;

type SpecName = keyof typeof SPECS;

/** The functions are read once at load. */
const NATIVE: Record<SpecName, Map<string, Native>> = Object.fromEntries(
  Object.entries(SPECS).map(([name, spec]) => [
    name,
    new Map(
      [...spec.pure, ...("mutating" in spec ? spec.mutating : [])].map((method) => [
        method,
        (spec.proto as unknown as Record<string, Native>)[method] as Native,
      ]),
    ),
  ]),
) as Record<SpecName, Map<string, Native>>;

const list = (names: string[] | undefined) => new Set(names ?? []);

function guardResult(key: string, receiver: unknown, args: unknown[]) {
  const size = typeof args[0] === "number" ? args[0] : 0;
  if (key === "repeat" && typeof receiver === "string" && receiver.length * size > MAX_SIZE * 2) {
    throw new ExpressionError("The text is too long");
  }
  if ((key === "padStart" || key === "padEnd") && size > MAX_SIZE * 2) {
    throw new ExpressionError("The text is too long");
  }
}

/** A function value of an expression, or a global that can be called, such as `String`. */
const isCallable = (value: unknown): boolean =>
  value instanceof HostFunction ||
  typeof value === "function" ||
  (value instanceof Namespace && value.behavior.call !== undefined);

/** The number of items of a value, for the budget. */
export function sizeOf(value: unknown): number {
  if (typeof value === "string" || Array.isArray(value)) return value.length;
  return 0;
}

/** Uses budget for the work on a value and for the value that came out. */
export function account(ctx: Ctx, _input: unknown, output: unknown) {
  const size = sizeOf(output);
  if (size > 64) ctx.charge(size >> 6);
  if (typeof output === "string") ctx.alloc(output.length * 2);
  else if (Array.isArray(output)) ctx.alloc(output.length * 8);
}

/** The methods of a text that take a regex. */
const REGEX_METHODS = new Set(["match", "matchAll", "replace", "replaceAll", "search", "split"]);

function regexMethod(
  re: SafeRegExp,
  input: string,
  key: string,
  args: unknown[],
  ctx: Ctx,
): unknown {
  switch (key) {
    case "match": {
      if (!re.global) {
        const found = re.find(input, 0);
        return found ? matchArray(found, input, ctx) : null;
      }
      const all = re.all(input);
      return all.length === 0 ? null : ctx.own(all.map((m) => m.groups[0]));
    }
    case "matchAll": {
      if (!re.global) throw new ExpressionError("matchAll needs a regex with the g flag");
      return ctx.own(re.all(input).map((m) => matchArray(m, input, ctx)));
    }
    case "search":
      return re.find(input, 0)?.index ?? -1;
    case "split":
      return ctx.own(regexSplit(re, input, typeof args[1] === "number" ? args[1] : undefined));
    default:
      return regexReplace(re, input, args[1], ctx, key === "replaceAll");
  }
}

function callNative(
  spec: SpecName,
  recv: unknown,
  key: string,
  args: unknown[],
  ctx: Ctx,
): unknown {
  const definition: NativeSpec = SPECS[spec];
  const native = NATIVE[spec].get(key) as Native;
  if (
    list(definition.mutating).has(key) &&
    !(typeof recv === "object" && recv !== null && ctx.isOwned(recv))
  ) {
    throw new ExpressionError(`"${key}" changes the value. Copy it first, for example [...list]`);
  }
  for (const arg of args) untainted(arg);
  guardResult(key, recv, args);
  checkNativeLocale(key, args);
  if (spec === "string" && typeof recv === "string" && args[0] instanceof SafeRegExp) {
    if (!REGEX_METHODS.has(key)) throw new ExpressionError(`"${key}" does not take a regex`);
    const result = regexMethod(args[0], recv, key, args, ctx);
    account(ctx, recv, result);
    return result;
  }
  // Charge for the input before the native function reads it.
  ctx.charge(sizeOf(recv) >> 6);
  // `flat(Infinity)` goes 100 levels.
  const callArgs = args.map((arg, index) =>
    spec === "array" && key === "flat" && index === 0 && typeof arg === "number"
      ? Math.min(arg, 100)
      : isCallable(arg)
        ? ctx.callable(arg)
        : arg,
  );
  let result = Reflect.apply(native, recv, callArgs);
  if (list(definition.iterators).has(key) && result !== null && typeof result === "object") {
    result = Array.from(result as Iterable<unknown>);
  }
  if (Array.isArray(result) && list(definition.fresh).has(key)) ctx.own(result);
  account(ctx, recv, result);
  return result;
}

const bound = (name: string, impl: (args: unknown[], ctx: Ctx) => unknown) =>
  new HostFunction(name, impl);

function extension<R>(table: MethodTable<R>, recv: R, key: string, fresh?: Set<string>) {
  const method = table[key] as Method<R>;
  return bound(key, (args, ctx) => {
    for (const arg of args) untainted(arg);
    ctx.charge(sizeOf(recv) >> 6);
    const result = method(recv, args, ctx);
    if (fresh?.has(key) && result !== null && typeof result === "object") ctx.own(result);
    account(ctx, recv, result);
    return result;
  });
}

function nativeOf(spec: SpecName, recv: unknown, key: string): HostFunction | undefined {
  if (!NATIVE[spec].has(key)) return undefined;
  return bound(key, (args, ctx) => callNative(spec, recv, key, args, ctx));
}

/** A conversion every value has: `toString`, `toNumber` and `toBoolean`. */
function conversion(recv: unknown, key: string): HostFunction | undefined {
  if (key === "toString") return bound(key, () => stringify(recv));
  if (key === "toNumber") return bound(key, () => toNumber(recv));
  if (key === "toBoolean") return bound(key, () => toBoolean(recv));
  return undefined;
}

function toNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  if (Number.isNaN(number)) {
    throw new ExpressionError(`Cannot turn ${JSON.stringify(value) ?? "undefined"} into a number`);
  }
  return number;
}

function toBoolean(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string")
    return !new Set(["0", "false", "no"]).has(value.trim().toLowerCase());
  throw new ExpressionError(
    `Cannot turn ${JSON.stringify(value) ?? "undefined"} into true or false`,
  );
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0] ?? 0;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j] ?? 0;
      row[j] = Math.min(
        (row[j] ?? 0) + 1,
        (row[j - 1] ?? 0) + 1,
        previous + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      previous = current;
    }
  }
  return row[b.length] ?? 0;
}

function similarKeys(key: string, keys: string[]): string[] {
  const lower = key.toLowerCase();
  return keys
    .map((k) => ({ k, d: distance(lower, k.toLowerCase()) }))
    .filter(
      ({ k, d }) => d <= 2 || k.toLowerCase().includes(lower) || lower.includes(k.toLowerCase()),
    )
    .sort((x, y) => x.d - y.d)
    .slice(0, 3)
    .map(({ k }) => k);
}

const asIndex = (key: string | number): number | undefined => {
  if (typeof key === "number") return key;
  return /^(?:0|[1-9][0-9]*)$/.test(key) ? Number(key) : undefined;
};

function luxonMember(
  recv: DateTime | Duration | Interval,
  key: string,
  props: Set<string>,
  methods: Set<string>,
  ext?: MethodTable<never>,
): unknown {
  if (ext && has(ext, key)) {
    const table = ext as MethodTable<typeof recv>;
    const method = table[key] as Method<typeof recv>;
    return bound(key, (args, ctx) => {
      for (const arg of args) untainted(arg);
      checkLuxonArgs(key, args);
      return method(recv, args, ctx);
    });
  }
  if (props.has(key)) return (recv as unknown as Record<string, unknown>)[key];
  if (methods.has(key)) {
    const native = (recv as unknown as Record<string, Native>)[key] as Native;
    return bound(key, (args, ctx) => {
      for (const arg of args) untainted(arg);
      checkLuxonArgs(key, args);
      return Reflect.apply(
        native,
        recv,
        args.map((arg) => (isCallable(arg) ? ctx.callable(arg) : arg)),
      );
    });
  }
  return undefined;
}

/** Reads `object[key]`. The only way an expression reads a member of a value. */
export function readMember(ctx: Ctx, object: unknown, key: unknown, path: string): unknown {
  untainted(object);
  untainted(key);
  if (object === null || object === undefined) {
    throw new ExpressionError(`Cannot read "${String(key)}" of ${String(object)}`, path);
  }
  if (typeof key !== "string" && typeof key !== "number") {
    throw new ExpressionError("A key must be a string or a number", path);
  }
  if (typeof key === "string" && BLOCKED_KEYS.has(key)) {
    throw new ExpressionError(`Key "${key}" is not allowed`, path);
  }
  const name = String(key);

  if (object instanceof StrictRecord) {
    if (Object.hasOwn(object.values, name)) {
      const value = object.values[name];
      // A credential field is a secret: see `Tainted`.
      return object.label.startsWith("Field of credential") ? new Tainted(value) : value;
    }
    const similar = similarKeys(name, Object.keys(object.values));
    const hint = similar.length > 0 ? ` Did you mean: ${similar.join(", ")}?` : "";
    throw new ExpressionError(`${object.label} "${name}" does not exist.${hint}`, path);
  }
  if (object instanceof HostObject) return object.get(name, ctx);
  if (object instanceof HostFunction || typeof object === "function") return undefined;
  if (object instanceof SafeRegExp) return regexpMember(object, name);

  if (Array.isArray(object)) {
    const index = asIndex(key);
    if (index !== undefined) return object[index];
    if (name === "length") return object.length;
    if (name === "index" || name === "input" || name === "groups") {
      return Object.hasOwn(object, name)
        ? (object as unknown as Record<string, unknown>)[name]
        : undefined;
    }
    if (has(arrayMethods, name)) return extension(arrayMethods, object, name, FRESH_ARRAY_METHODS);
    return nativeOf("array", object, name) ?? conversion(object, name);
  }
  if (typeof object === "string") {
    const index = asIndex(key);
    if (index !== undefined) return object[index];
    if (name === "length") return object.length;
    if (has(stringMethods, name)) return extension(stringMethods, object, name);
    return nativeOf("string", object, name) ?? conversion(object, name);
  }
  if (typeof object === "number") {
    if (has(numberMethods, name)) return extension(numberMethods, object, name);
    return nativeOf("number", object, name) ?? conversion(object, name);
  }
  if (typeof object === "boolean") {
    if (has(booleanMethods, name)) return extension(booleanMethods, object, name);
    return nativeOf("boolean", object, name) ?? conversion(object, name);
  }
  if (typeof object !== "object") return undefined;

  if (isDateTime(object)) {
    return luxonMember(
      object,
      name,
      DATETIME_PROPS,
      DATETIME_NATIVE,
      dateTimeMethods as MethodTable<never>,
    );
  }
  if (isDuration(object)) return luxonMember(object, name, DURATION_PROPS, DURATION_METHODS);
  if (isInterval(object)) return luxonMember(object, name, INTERVAL_PROPS, INTERVAL_METHODS);
  if (object instanceof Zone) {
    return ["name", "type", "isUniversal", "isValid"].includes(name)
      ? (object as unknown as Record<string, unknown>)[name]
      : undefined;
  }
  if (isDate(object)) {
    if (has(dateMethods, name)) return extension(dateMethods, object, name);
    return nativeOf("date", object, name);
  }
  if (object instanceof Map || object instanceof Set) {
    if (name === "size") return object.size;
    return nativeOf(object instanceof Map ? "map" : "set", object, name);
  }
  if (object instanceof Error) {
    if (name === "message" || name === "name") return object[name];
    return nativeOf("error", object, name);
  }
  if (isPlainObject(object)) {
    if (Object.hasOwn(object, name)) return object[name];
    if (has(objectMethods, name))
      return extension(objectMethods, object, name, FRESH_OBJECT_METHODS);
    return conversion(object, name);
  }
  // Other objects (a class of the engine): only their own data.
  return Object.hasOwn(object, name) ? (object as Record<string, unknown>)[name] : undefined;
}

function regexpMember(re: SafeRegExp, name: string): unknown {
  switch (name) {
    case "source":
    case "flags":
    case "global":
    case "sticky":
    case "lastIndex":
      return re[name];
    case "ignoreCase":
      return re.flags.includes("i");
    case "multiline":
      return re.flags.includes("m");
    case "test":
      return bound("test", (args, ctx) => {
        const text = String(untainted(args[0]));
        ctx.charge(text.length >> 6);
        return re.exec(text) !== null;
      });
    case "exec":
      return bound("exec", (args, ctx) => {
        const text = String(untainted(args[0]));
        ctx.charge(text.length >> 6);
        const found = re.exec(text);
        return found ? matchArray(found, text, ctx) : null;
      });
    case "toString":
      return bound("toString", () => re.toString());
    default:
      return undefined;
  }
}

export function typeName(value: unknown): string {
  return describe(value);
}
