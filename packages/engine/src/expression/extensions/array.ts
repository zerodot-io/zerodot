// SPDX-License-Identifier: AGPL-3.0-only
import { safeJson } from "../bounded";
import { ExpressionError } from "../errors";
import { isPlainObject } from "../host";
import { identity, type MethodTable, numberArg } from "./util";

function numbers(list: unknown[], name: string): number[] {
  for (const item of list) {
    if (typeof item !== "number") {
      throw new ExpressionError(`${name} needs a list of numbers`);
    }
  }
  return list as number[];
}

const empty = (value: unknown) => value === null || value === undefined || value === "";

function uniqueBy(list: unknown[], keys: string[]): unknown[] {
  const seen = new Set<string>();
  const out: unknown[] = [];
  for (const item of list) {
    let key: string;
    if (keys.length > 0 && isPlainObject(item)) {
      key = identity(keys.map((k) => (Object.hasOwn(item, k) ? item[k] : undefined)));
    } else key = identity(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function listArg(args: unknown[], name: string): unknown[] {
  const value = args[0];
  if (!Array.isArray(value)) throw new ExpressionError(`${name} needs a list`);
  return value;
}

/** Keys as separate arguments, or one text with commas. */
function keyArgs(args: unknown[]): string[] {
  return args.flatMap((arg) =>
    typeof arg === "string" ? arg.split(",").map((k) => k.trim()) : [],
  );
}

/** Methods that give a new list. The expression may change that list. */
export const FRESH_ARRAY_METHODS = new Set([
  "append",
  "chunk",
  "compact",
  "difference",
  "intersection",
  "union",
  "pluck",
  "removeDuplicates",
  "unique",
  "renameKeys",
  "reverse",
  "sort",
]);

export const arrayMethods: MethodTable<unknown[]> = {
  append: (list, args) => [...list, ...args],
  average: (list) => {
    const values = numbers(list, "average");
    return values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
  },
  max: (list) => Math.max(...numbers(list, "max")),
  min: (list) => Math.min(...numbers(list, "min")),
  sum: (list) => numbers(list, "sum").reduce((a, b) => a + b, 0),
  chunk: (list, args) => {
    const size = numberArg(args, 0, 1, "chunk");
    if (!Number.isInteger(size) || size < 1)
      throw new ExpressionError("chunk needs a size of 1 or more");
    const out: unknown[][] = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
  },
  compact: (list) => list.filter((item) => !empty(item)),
  difference: (list, args) => {
    const other = new Set(listArg(args, "difference").map(identity));
    return list.filter((item) => !other.has(identity(item)));
  },
  intersection: (list, args) => {
    const other = new Set(listArg(args, "intersection").map(identity));
    return uniqueBy(
      list.filter((item) => other.has(identity(item))),
      [],
    );
  },
  union: (list, args) => uniqueBy([...list, ...listArg(args, "union")], []),
  first: (list) => list[0],
  last: (list) => list[list.length - 1],
  isEmpty: (list) => list.length === 0,
  isNotEmpty: (list) => list.length > 0,
  pluck: (list, args) => {
    const fields = args.filter((a): a is string => typeof a === "string");
    if (fields.length === 0) return [...list];
    const read = (item: unknown, field: string) =>
      isPlainObject(item) && Object.hasOwn(item, field) ? item[field] : undefined;
    if (fields.length === 1) return list.map((item) => read(item, fields[0] as string));
    return list.map((item) => fields.map((field) => read(item, field)));
  },
  randomItem: (list) => list[Math.floor(Math.random() * list.length)],
  removeDuplicates: (list, args) => uniqueBy(list, keyArgs(args)),
  unique: (list, args) => uniqueBy(list, keyArgs(args)),
  renameKeys: (list, args) => {
    if (args.length === 0 || args.length % 2 !== 0) {
      throw new ExpressionError("renameKeys needs pairs of old and new names");
    }
    const pairs: [string, string][] = [];
    for (let i = 0; i < args.length; i += 2) {
      pairs.push([String(args[i]), String(args[i + 1])]);
    }
    return list.map((item) => {
      if (!isPlainObject(item)) return item;
      const out: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(item)) {
        const renamed = pairs.find(([from]) => from === key)?.[1] ?? key;
        Object.defineProperty(out, renamed, {
          value,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
      return out;
    });
  },
  reverse: (list) => [...list].reverse(),
  smartJoin: (list, args) => {
    const [keyField, valueField] = args;
    if (typeof keyField !== "string" || typeof valueField !== "string") {
      throw new ExpressionError("smartJoin needs two field names as text");
    }
    const out: Record<string, unknown> = {};
    for (const item of list) {
      if (isPlainObject(item) && Object.hasOwn(item, keyField) && Object.hasOwn(item, valueField)) {
        Object.defineProperty(out, String(item[keyField]), {
          value: item[valueField],
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
    }
    return out;
  },
  sort: (list, args, ctx) => {
    const copy = [...list];
    const fn = args[0];
    // The JavaScript default: by text, so 10 comes before 9.
    if (fn === undefined) return copy.sort();
    return copy.sort((a, b) => Number(ctx.call(fn, [a, b])));
  },
  toJsonString: (list) => safeJson(list),
  toString: (list: unknown[]) => safeJson(list),
};
