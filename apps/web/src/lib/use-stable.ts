// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useLayoutEffect, useRef } from "react";

function isPlain(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True if both values are equal one level deep. Arrays and plain objects compare item by item. */
export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => Object.is(item, b[i]));
  }
  if (isPlain(a) && isPlain(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && Object.is(a[key], b[key]))
    );
  }
  return false;
}

/** A function with a fixed identity that calls the newest `fn`. */
export function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R) {
  const ref = useRef(fn);
  // Write the ref in a layout effect, not in render: a render that React drops must not leak.
  useLayoutEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A): R => ref.current(...args), []);
}

/** The last value while the new value is shallow equal to it. */
export function useShallowStable<T>(value: T): T {
  const ref = useRef(value);
  if (!shallowEqual(ref.current, value)) ref.current = value;
  return ref.current;
}
