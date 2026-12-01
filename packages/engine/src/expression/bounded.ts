// SPDX-License-Identifier: AGPL-3.0-only
import { BudgetError, ExpressionError } from "./errors";
import { isPlainObject, TAINT_MESSAGE, Tainted } from "./host";

/** The most lists and objects one walk may visit. A shared part counts each time it is met. */
export const MAX_VISITS = 1_000_000;
/** The most list items and fields one walk may read. */
const MAX_WORK = 20_000_000;

/**
 * Walks a value before any native function walks it, and stops a value that is too big: a
 * list that holds the same list twice, 25 times over, has 33 million paths. A credential value
 * inside the data is an error. Returns the number of visits, for the budget.
 */
export function guardData(value: unknown, charge?: (items: number) => void): number {
  if (value instanceof Tainted) throw new ExpressionError(TAINT_MESSAGE);
  if (value === null || typeof value !== "object") return 0;
  const started = Date.now();
  const stack: unknown[] = [value];
  let visits = 0;
  let work = 0;
  while (stack.length > 0) {
    const item = stack.pop();
    if (item instanceof Tainted) throw new ExpressionError(TAINT_MESSAGE);
    if (item === null || typeof item !== "object") continue;
    if (++visits > MAX_VISITS) throw new ExpressionError("The data is too big");
    if ((visits & 1023) === 0 && Date.now() - started > 1000) {
      throw new BudgetError("Expression took too long");
    }
    if (Array.isArray(item)) {
      work += item.length;
      for (let i = 0; i < item.length; i++) stack.push(item[i]);
    } else if (isPlainObject(item)) {
      const values = Object.values(item);
      work += values.length;
      for (const v of values) stack.push(v);
    } else if (item instanceof Map) {
      work += item.size * 2;
      for (const [k, v] of item) stack.push(k, v);
    } else if (item instanceof Set) {
      work += item.size;
      for (const v of item) stack.push(v);
    }
    if (work > MAX_WORK) throw new ExpressionError("The data is too big");
  }
  charge?.((visits + work) >> 6);
  return visits;
}

/** `JSON.stringify` for a value that was checked first. */
export function safeJson(value: unknown): string {
  guardData(value);
  return JSON.stringify(value) ?? "";
}
