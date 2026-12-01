// SPDX-License-Identifier: AGPL-3.0-only
import { safeJson } from "../bounded";
import { ExpressionError } from "../errors";
import { isPlainObject } from "../host";
import { type MethodTable, stringify } from "./util";

type Obj = Record<string, unknown>;

export const set = (target: Obj, key: string, value: unknown) =>
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });

const fromEntries = (entries: [string, unknown][]): Obj => {
  const out: Obj = {};
  for (const [key, value] of entries) set(out, key, value);
  return out;
};

/** A shallow merge. A key of `base` wins over the same key of `other`. */
function merge(base: Obj, other: Obj): Obj {
  const out: Obj = {};
  for (const [key, value] of Object.entries(other)) set(out, key, value);
  for (const [key, value] of Object.entries(base)) set(out, key, value);
  return out;
}

const contains = (value: unknown, text: unknown): boolean =>
  stringify(value).includes(stringify(text));

export const FRESH_OBJECT_METHODS = new Set([
  "compact",
  "keepFieldsContaining",
  "removeFieldsContaining",
  "keys",
  "values",
  "merge",
  "removeField",
]);

export const objectMethods: MethodTable<Obj> = {
  compact: (o) =>
    fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== "")),
  hasField: (o, args) => typeof args[0] === "string" && Object.hasOwn(o, args[0]),
  isEmpty: (o) => Object.keys(o).length === 0,
  isNotEmpty: (o) => Object.keys(o).length > 0,
  keepFieldsContaining: (o, args) =>
    fromEntries(Object.entries(o).filter(([, v]) => contains(v, args[0]))),
  removeFieldsContaining: (o, args) =>
    fromEntries(Object.entries(o).filter(([, v]) => !contains(v, args[0]))),
  keys: (o) => Object.keys(o),
  values: (o) => Object.values(o),
  merge: (o, args) => {
    if (!isPlainObject(args[0])) throw new ExpressionError("merge needs an object");
    return merge(o, args[0]);
  },
  removeField: (o, args) => fromEntries(Object.entries(o).filter(([k]) => k !== args[0])),
  toJsonString: (o) => safeJson(o),
  urlEncode: (o) =>
    Object.entries(o)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(stringify(v))}`)
      .join("&"),
  toString: (o: Obj) => safeJson(o),
};
