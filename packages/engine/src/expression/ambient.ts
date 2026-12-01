// SPDX-License-Identifier: AGPL-3.0-only
import { DateTime } from "luxon";
import { isRecord } from "../items";
import { ExpressionError } from "./errors";
import { type Ctx, fn, HostObject, isPlainObject } from "./host";

/** One item as `{ json, binary? }`. For a value that is not an object, `json` is the value. */
export type ItemWrap = { json: unknown; binary?: unknown };

function wrapItem(item: unknown): ItemWrap {
  return {
    json: item,
    ...(isRecord(item) && isRecord(item.binary) ? { binary: item.binary } : {}),
  };
}

/** The items of a node output. A list is the items. Other data is one item. Null is an empty item. */
export function wrapItems(data: unknown): ItemWrap[] {
  if (Array.isArray(data)) return data.map(wrapItem);
  return [wrapItem(data === null || data === undefined ? {} : data)];
}

/** The first item of a node output, without a copy of the others. */
const firstItem = (data: unknown): ItemWrap | undefined =>
  Array.isArray(data) ? (data.length > 0 ? wrapItem(data[0]) : undefined) : wrapItems(data)[0];

const lastItem = (data: unknown): ItemWrap | undefined =>
  Array.isArray(data) ? (data.length > 0 ? wrapItem(data.at(-1)) : undefined) : wrapItems(data)[0];

/** The most keys that `$execution.customData` keeps. */
const CUSTOM_DATA_LIMIT = 100;

/** `$execution.customData`: text values kept for the run. */
export class CustomData extends HostObject {
  constructor(private readonly store: Map<string, string>) {
    super();
  }

  toJSON(): undefined {
    return undefined;
  }

  private put(key: unknown, value: unknown) {
    if (typeof key !== "string" || key === "") {
      throw new ExpressionError("customData: the key must be text");
    }
    if (typeof value === "object" && value !== null) {
      throw new ExpressionError("customData: the value must be text");
    }
    if (!this.store.has(key) && this.store.size >= CUSTOM_DATA_LIMIT) {
      throw new ExpressionError(`customData keeps at most ${CUSTOM_DATA_LIMIT} keys`);
    }
    this.store.set(key, String(value));
  }

  get(key: string): unknown {
    switch (key) {
      case "get":
        return fn("customData.get", (args) => this.store.get(String(args[0])));
      case "getAll":
        return fn("customData.getAll", (_args, ctx) => ctx.own(Object.fromEntries(this.store)));
      case "set":
        return fn("customData.set", (args) => {
          this.put(args[0], args[1]);
        });
      case "setAll":
        return fn("customData.setAll", (args) => {
          if (!isPlainObject(args[0])) throw new ExpressionError("setAll needs an object");
          for (const [k, v] of Object.entries(args[0])) this.put(k, v);
        });
      default:
        return undefined;
    }
  }
}

/** The saved result of a node, as `$node["Name"]`. Its `params` are not part of its JSON form. */
export class NodeEntry extends HostObject {
  readonly data: unknown;
  declare readonly params: unknown;
  constructor(data: unknown, params: unknown) {
    super();
    this.data = data;
    Object.defineProperty(this, "params", { value: params, enumerable: false });
  }

  get(key: string): unknown {
    switch (key) {
      case "data":
        return this.data;
      case "json":
        return firstItem(this.data)?.json;
      case "params":
        return this.params;
      default:
        return undefined;
    }
  }
}

function indexOfItem(scope: Record<string, unknown>): number {
  const index = Object.hasOwn(scope, "$itemIndex") ? scope.$itemIndex : scope.$index;
  return typeof index === "number" ? index : 0;
}

/** The current item, as it is. `$item` in a node that runs for each item, else the first input. */
export function currentItem(scope: Record<string, unknown>): unknown {
  if (Object.hasOwn(scope, "$item")) return scope.$item;
  const input = scope.$input;
  return Array.isArray(input) ? input[0] : input;
}

const INPUT_MEMBERS = new Set(["all", "first", "last", "item", "params"]);

/**
 * `$input.all()`, `.first()`, `.last()`, `.item` and `.params`. `all`, `first` and `last` count
 * only when they are called, so a data key with that name can still be read. `item` and `params`
 * are data, so an own property of the raw input wins (the loop node gives `{ item, index }`).
 */
export function inputMember(
  scope: Record<string, unknown>,
  key: string,
  calling: boolean,
): { value: unknown } | null {
  if (!INPUT_MEMBERS.has(key)) return null;
  const raw = scope.$input;
  if ((key === "item" || key === "params") && isRecord(raw) && Object.hasOwn(raw, key)) return null;
  switch (key) {
    case "all":
      return calling ? { value: fn("$input.all", (_args, ctx) => ctx.own(wrapItems(raw))) } : null;
    case "first":
      return calling ? { value: fn("$input.first", () => firstItem(raw)) } : null;
    case "last":
      return calling ? { value: fn("$input.last", () => lastItem(raw)) } : null;
    case "item":
      return { value: wrapItem(currentItem(scope)) };
    default:
      return { value: scope.$parameter ?? {} };
  }
}

class NodeAccessor extends HostObject {
  constructor(
    private readonly name: string,
    private readonly entry: { data: unknown; params: unknown } | undefined,
    private readonly scope: Record<string, unknown>,
  ) {
    super();
  }

  private ran(): { data: unknown; params: unknown } {
    if (!this.entry) throw new ExpressionError(`Node "${this.name}" has not run`);
    return this.entry;
  }

  get(key: string): unknown {
    if (key === "isExecuted") return this.entry !== undefined;
    const entry = this.ran();
    const items = () => wrapItems(entry.data);
    switch (key) {
      case "all":
        return fn(`$("${this.name}").all`, (_args, ctx: Ctx) => ctx.own(items()));
      case "first":
        return fn(`$("${this.name}").first`, () => firstItem(entry.data));
      case "last":
        return fn(`$("${this.name}").last`, () => lastItem(entry.data));
      case "item": {
        const data = entry.data;
        if (!Array.isArray(data)) return firstItem(data);
        const at = indexOfItem(this.scope);
        return data.length > 0 ? wrapItem(at < data.length ? data[at] : data[0]) : undefined;
      }
      case "itemMatching":
        return fn(`$("${this.name}").itemMatching`, (args) => {
          const index = args[0];
          const found = typeof index === "number" ? items()[index] : undefined;
          if (!found) throw new ExpressionError(`Node "${this.name}" has no item ${String(index)}`);
          return found;
        });
      case "params":
        return entry.params ?? {};
      case "json":
        return firstItem(entry.data)?.json;
      case "data":
        return entry.data;
      default:
        return undefined;
    }
  }
}

/** `$("Node name")`. */
function nodeFunction(scope: Record<string, unknown>) {
  return fn("$", (args) => {
    const name = args[0];
    if (typeof name !== "string") throw new ExpressionError("$() needs the name of a node");
    const nodes = scope.$node;
    let entry: { data: unknown; params: unknown } | undefined;
    if (isRecord(nodes) && Object.hasOwn(nodes, name)) {
      const found = nodes[name];
      if (found instanceof NodeEntry) entry = { data: found.data, params: found.params };
      else if (isRecord(found)) entry = { data: found.data, params: found.params };
    }
    return new NodeAccessor(name, entry, scope);
  });
}

/** Values that one evaluation computes once, so `$now` is the same all through it. */
export type Memo = Map<string, unknown>;

function customDataOf(memo: Memo): CustomData {
  let custom = memo.get("customData") as CustomData | undefined;
  if (!custom) {
    custom = new CustomData(new Map());
    memo.set("customData", custom);
  }
  return custom;
}

function executionFor(scope: Record<string, unknown>, memo: Memo): unknown {
  if (isRecord(scope.$execution)) {
    return scope.$execution.customData
      ? scope.$execution
      : { ...scope.$execution, customData: customDataOf(memo) };
  }
  const run = isRecord(scope.$run) ? scope.$run : {};
  return {
    id: typeof run.id === "string" ? run.id : "",
    mode: "production",
    resumeUrl: "",
    resumeFormUrl: "",
    customData: customDataOf(memo),
  };
}

/**
 * Names that the engine adds when the scope has no value of that name. A node that gets a plain
 * scope (the run context) still reads `$json`, `$now`, `$(...)` and the rest.
 */
export function ambientVariable(
  name: string,
  scope: Record<string, unknown>,
  memo: Memo,
): { value: unknown } | null {
  switch (name) {
    case "$json":
      return { value: currentItem(scope) };
    case "$binary": {
      const item = currentItem(scope);
      return { value: isRecord(item) && isRecord(item.binary) ? item.binary : {} };
    }
    case "$":
      return { value: nodeFunction(scope) };
    case "$itemIndex":
      return { value: indexOfItem(scope) };
    case "$runIndex":
      return { value: 0 };
    case "$nodeVersion":
      return { value: 1 };
    case "$parameter":
      return { value: {} };
    case "$prevNode":
      return { value: { name: "", outputIndex: 0, runIndex: 0 } };
    case "$workflow":
      return { value: { id: "", name: "", active: false } };
    case "$now":
    case "$today": {
      let now = memo.get("now") as DateTime | undefined;
      if (!now) {
        now = DateTime.now();
        memo.set("now", now);
      }
      return { value: name === "$now" ? now : now.startOf("day") };
    }
    case "$execution":
    case "$exec": {
      let value = memo.get("execution");
      if (!value) {
        value = executionFor(scope, memo);
        memo.set("execution", value);
      }
      return { value };
    }
    default:
      return null;
  }
}
