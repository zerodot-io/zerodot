// SPDX-License-Identifier: AGPL-3.0-only
import { ExpressionError } from "./errors";

/** What a host function can use of the running expression. */
export interface Ctx {
  /** Marks a new value as made by this expression, so the expression may change it. */
  own<T>(value: T): T;
  /** Marks a new value and all values inside it. */
  ownDeep<T>(value: T): T;
  isOwned(value: object): boolean;
  /** The scope the expression runs with. */
  readonly scope: Record<string, unknown>;
  /** Calls any function value of an expression. */
  call(fn: unknown, args: unknown[]): unknown;
  /** A JavaScript function for a function value of an expression, to give to a native method. */
  callable(fn: unknown): unknown;
  /** Uses steps of the budget for work that a native function does. One unit is 64 items. */
  charge(items: number): void;
  /** Counts memory that the expression makes. Throws when the limit is passed. */
  alloc(bytes: number): void;
}

export type HostImpl = (args: unknown[], ctx: Ctx) => unknown;

/** A function that the engine gives to expressions. It is not a JavaScript function. */
export class HostFunction {
  constructor(
    readonly name: string,
    readonly impl: HostImpl,
  ) {
    Object.freeze(this);
  }
}

/** An object that reads its own members. Expressions can read it, never change it. */
export abstract class HostObject {
  abstract get(key: string, ctx: Ctx): unknown;
}

/** A global such as `Math` or `DateTime`: members, and maybe a call and a `new`. */
export class Namespace extends HostObject {
  constructor(
    readonly name: string,
    readonly members: Record<string, unknown>,
    readonly behavior: {
      call?: HostImpl;
      construct?: HostImpl;
      instanceOf?: (value: unknown) => boolean;
    } = {},
  ) {
    super();
    Object.freeze(this.members);
    Object.freeze(this.behavior);
    Object.freeze(this);
  }

  get(key: string): unknown {
    return Object.hasOwn(this.members, key) ? this.members[key] : undefined;
  }
}

/**
 * An object where a missing key is an error, not `undefined`. Used for `$vars`,
 * so a mistyped variable name fails the node and names the keys that are close.
 */
export class StrictRecord {
  constructor(
    readonly label: string,
    readonly values: Record<string, unknown>,
  ) {}
}

/**
 * A value of a credential. It can be used whole, or joined with text. Any other use is an error,
 * so a secret cannot be changed into a form that the log masking does not know.
 */
export class Tainted {
  readonly #value: unknown;
  constructor(value: unknown) {
    this.#value = value;
    Object.freeze(this);
  }

  /** The secret. Only the engine reads it. It is not a key, so no walk of the data sees it. */
  get value(): unknown {
    return this.#value;
  }

  /** Stops `JSON.stringify` of a secret. */
  toJSON(): never {
    throw new ExpressionError(TAINT_MESSAGE);
  }
}

export const TAINT_MESSAGE = "A credential value can only be used whole or joined with text";

/** Stops a tainted value. */
export function untainted<T>(value: T): T {
  if (value instanceof Tainted) throw new ExpressionError(TAINT_MESSAGE);
  return value;
}

export const fn = (name: string, impl: HostImpl): HostFunction => new HostFunction(name, impl);

export const fail = (message: string): never => {
  throw new ExpressionError(message);
};

/** A plain object or a list: the only objects that an expression can look into. */
export const isDataObject = (value: unknown): value is Record<string, unknown> =>
  Array.isArray(value) || isPlainObject(value);

/** The own keys of a value that holds data. Host objects, dates and the like have none. */
export function dataKeys(value: unknown): string[] {
  if (typeof value === "string") return Array.from(value, (_, i) => String(i));
  return isDataObject(value) ? Object.keys(value) : [];
}

export const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** Names that an expression can never read or write. */
export const BLOCKED_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
]);

export const MAX_SIZE = 5_000_000;
