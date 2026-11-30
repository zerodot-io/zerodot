// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useSyncExternalStore } from "react";

/** A small store of values by key. A listener hears only about its own key. */
export interface KeyedStore<V> {
  /** Replace all values. Only the listeners of keys that changed run. */
  set(map: Record<string, V>): void;
  get(key: string): V | undefined;
  subscribe(key: string, listener: () => void): () => void;
}

export function createKeyedStore<V>(): KeyedStore<V> {
  let current: Record<string, V> = {};
  const listeners = new Map<string, Set<() => void>>();

  return {
    set(next) {
      const previous = current;
      current = next;
      const changed = new Set<string>();
      for (const key of Object.keys(next)) {
        if (!Object.is(previous[key], next[key])) changed.add(key);
      }
      for (const key of Object.keys(previous)) {
        if (!(key in next)) changed.add(key);
      }
      for (const key of changed) {
        // Copy the set, so a listener can unsubscribe while it runs.
        for (const listener of [...(listeners.get(key) ?? [])]) listener();
      }
    },
    get: (key) => current[key],
    subscribe(key, listener) {
      let set = listeners.get(key);
      if (!set) {
        set = new Set();
        listeners.set(key, set);
      }
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0) listeners.delete(key);
      };
    },
  };
}

/** Read the value of one key. The component renders again only when this value changes. */
export function useKeyedValue<V>(store: KeyedStore<V>, key: string): V | undefined {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(key, listener),
    [store, key],
  );
  return useSyncExternalStore(
    subscribe,
    () => store.get(key),
    () => store.get(key),
  );
}
