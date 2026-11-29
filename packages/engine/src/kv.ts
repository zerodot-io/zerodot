// SPDX-License-Identifier: AGPL-3.0-only

/** The longest time that a key lives after its last write, and the default: 30 days. */
export const KV_MAX_TTL_SECONDS = 30 * 24 * 60 * 60;
/** The most items that a list keeps, and the default. Older items go first. */
export const KV_MAX_LIST_ITEMS = 1000;
/** The longest key, in characters. */
export const KV_MAX_KEY_LENGTH = 256;
/** The largest value or list item, in bytes (UTF-8). */
export const KV_MAX_VALUE_BYTES = 1024 * 1024;

export type KeyValueOptions = {
  /** Seconds that the key lives after this write. Default and maximum: `KV_MAX_TTL_SECONDS`. */
  ttlSeconds?: number;
};

export type KeyValueListOptions = KeyValueOptions & {
  /** The most items that the list keeps. Default and maximum: `KV_MAX_LIST_ITEMS`. */
  maxItems?: number;
};

/**
 * A small store of text values for one workflow. All workers of the instance share it, and a key
 * stays when a worker restarts. A workflow cannot see the keys of another workflow. Each write
 * sets the time to live of the key again, so a key that nobody writes goes after some time.
 */
export type KeyValueStore = {
  /** The value of the key, or null when there is none. */
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options?: KeyValueOptions): Promise<void>;
  /** Deletes the key, a value or a list. */
  delete(key: string): Promise<void>;
  /** Adds values at the end of the list of the key. The oldest items past `maxItems` go. */
  listPush(key: string, values: string[], options?: KeyValueListOptions): Promise<void>;
  /**
   * The items from `start` to `stop` (both included), oldest first. A negative number counts
   * from the end: -1 is the last item. Default: all items.
   */
  listRange(key: string, start?: number, stop?: number): Promise<string[]>;
  /** Replaces all items of the list. No values deletes the key. */
  listReplace(key: string, values: string[], options?: KeyValueListOptions): Promise<void>;
};

/** The key, or an error when it is empty or too long. */
export function checkKey(key: string): string {
  if (typeof key !== "string" || key.length === 0) throw new Error("A key cannot be empty");
  if (key.length > KV_MAX_KEY_LENGTH) {
    throw new Error(`A key has at most ${KV_MAX_KEY_LENGTH} characters`);
  }
  return key;
}

const encoder = new TextEncoder();

/** The values, or an error when one is not text or is too large. */
export function checkValues(values: string[]): string[] {
  for (const value of values) {
    if (typeof value !== "string") throw new Error("A value must be text");
    if (encoder.encode(value).length > KV_MAX_VALUE_BYTES) {
      throw new Error(`A value has at most ${KV_MAX_VALUE_BYTES} bytes`);
    }
  }
  return values;
}

const limit = (value: number | undefined, max: number): number =>
  value === undefined || !Number.isFinite(value) || value < 1
    ? max
    : Math.min(Math.floor(value), max);

/** The time to live in seconds of a write. */
export const ttlOf = (options?: KeyValueOptions): number =>
  limit(options?.ttlSeconds, KV_MAX_TTL_SECONDS);

/** The most items of a list write. */
export const maxItemsOf = (options?: KeyValueListOptions): number =>
  limit(options?.maxItems, KV_MAX_LIST_ITEMS);

/** The items from `start` to `stop` (both included), as Redis LRANGE gives them. */
export function rangeOf<T>(items: T[], start = 0, stop = -1): T[] {
  const from = start < 0 ? Math.max(items.length + start, 0) : start;
  const to = stop < 0 ? items.length + stop : Math.min(stop, items.length - 1);
  return from > to ? [] : items.slice(from, to + 1);
}

type Entry = { value: string | string[]; expiresAt: number };

/**
 * A key-value store in the memory of this process. For tests, and for a worker with no shared
 * store. `now` gives the time in milliseconds.
 */
export function memoryKeyValueStore(now: () => number = Date.now): KeyValueStore {
  const entries = new Map<string, Entry>();
  const read = (key: string): Entry | undefined => {
    const entry = entries.get(checkKey(key));
    if (entry && entry.expiresAt <= now()) {
      entries.delete(key);
      return undefined;
    }
    return entry;
  };
  const list = (key: string): string[] => {
    const value = read(key)?.value;
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new Error(`The key "${key}" is not a list`);
    return value;
  };
  const write = (key: string, value: string | string[], ttl: number) => {
    entries.set(key, { value, expiresAt: now() + ttl * 1000 });
  };
  return {
    async get(key) {
      const value = read(key)?.value;
      if (Array.isArray(value)) throw new Error(`The key "${key}" is a list`);
      return value ?? null;
    },
    async set(key, value, options) {
      checkValues([value]);
      write(checkKey(key), value, ttlOf(options));
    },
    async delete(key) {
      entries.delete(checkKey(key));
    },
    async listPush(key, values, options) {
      checkValues(values);
      write(key, [...list(key), ...values].slice(-maxItemsOf(options)), ttlOf(options));
    },
    async listRange(key, start, stop) {
      return rangeOf(list(key), start, stop);
    },
    async listReplace(key, values, options) {
      checkValues(values);
      if (values.length === 0) entries.delete(checkKey(key));
      else write(checkKey(key), values.slice(-maxItemsOf(options)), ttlOf(options));
    },
  };
}
