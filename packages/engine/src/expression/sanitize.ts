// SPDX-License-Identifier: AGPL-3.0-only
import type { Duration, Interval } from "luxon";
import { NodeEntry } from "./ambient";
import { guardData } from "./bounded";
import { ExpressionError } from "./errors";
import { isDate, isDateTime, isDuration, isInterval } from "./extensions/util";
import {
  HostFunction,
  HostObject,
  isPlainObject,
  StrictRecord,
  TAINT_MESSAGE,
  Tainted,
} from "./host";
import { SafeRegExp } from "./regex";

const NO_FUNCTION = "The result has a function. Use a value instead";

/**
 * A value that is safe to give out of an expression: dates are ISO text, a Map is an object, a Set
 * is a list, and a function or a host object is an error. A value that needs no change is returned
 * as it is. With `taint: "unwrap"` a credential value gives its text. With "throw" it is an error.
 */
export function toData(
  value: unknown,
  taint: "unwrap" | "throw",
  mode: "result" | "json" = "result",
  charge?: (items: number) => void,
): unknown {
  // A credential value is allowed as the whole result only.
  if (value instanceof Tainted && taint === "unwrap") return value.value;
  guardData(value, charge);
  const path = new Set<object>();
  const walk = (item: unknown, depth: number): unknown => {
    if (depth > 100) throw new ExpressionError("The value is nested too deep");
    if (item === null || typeof item !== "object") {
      if (typeof item === "function") throw new ExpressionError(NO_FUNCTION);
      if (typeof item === "symbol" || typeof item === "bigint") return String(item);
      return item;
    }
    if (item instanceof Tainted) throw new ExpressionError(TAINT_MESSAGE);
    if (item instanceof NodeEntry) return walk({ data: item.data }, depth + 1);
    if (item instanceof HostFunction || item instanceof HostObject) {
      throw new ExpressionError(NO_FUNCTION);
    }
    if (isDateTime(item)) return item.toISO();
    if (isDate(item)) return Number.isNaN(item.getTime()) ? null : item.toISOString();
    if (isDuration(item)) return (item as Duration).toISO();
    if (isInterval(item)) return (item as Interval).toISO();
    // As JSON.stringify does: a Map, a Set, a regex and an error have no fields.
    if (mode === "json" && (item instanceof Map || item instanceof Set)) return {};
    if (mode === "json" && (item instanceof SafeRegExp || item instanceof Error)) return {};
    if (item instanceof SafeRegExp) return item.toString();
    if (item instanceof Error) return { name: item.name, message: item.message };
    if (path.has(item)) throw new ExpressionError("The value refers to itself");
    path.add(item);
    try {
      if (item instanceof Map) {
        const out: Record<string, unknown> = {};
        for (const [k, v] of item) define(out, String(k), walk(v, depth + 1));
        return out;
      }
      if (item instanceof Set) return Array.from(item, (v) => walk(v, depth + 1));
      if (item instanceof StrictRecord) return walk(item.values, depth + 1);
      if (Array.isArray(item)) {
        let copy: unknown[] | undefined;
        for (let i = 0; i < item.length; i++) {
          const next = walk(item[i], depth + 1);
          if (copy) copy.push(next);
          else if (next !== item[i]) {
            copy = item.slice(0, i);
            copy.push(next);
          }
        }
        return copy ?? item;
      }
      if (isPlainObject(item)) {
        let copy: Record<string, unknown> | undefined;
        const entries = Object.entries(item);
        for (let i = 0; i < entries.length; i++) {
          const [key, old] = entries[i] as [string, unknown];
          const next = walk(old, depth + 1);
          if (copy) define(copy, key, next);
          else if (next !== old) {
            copy = {};
            for (const [k, v] of entries.slice(0, i)) define(copy, k, v);
            define(copy, key, next);
          }
        }
        return copy ?? item;
      }
      // Another class from the engine or from the scope: it stays as it is.
      return item;
    } finally {
      path.delete(item);
    }
  };
  return walk(value, 0);
}

function define(target: object, key: string, value: unknown) {
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}
