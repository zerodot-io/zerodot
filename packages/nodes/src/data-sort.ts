// SPDX-License-Identifier: AGPL-3.0-only
import { defineNode, SANDBOX_MAX_CODE_CHARS, SANDBOX_MAX_TIMEOUT_MS } from "@zerodot/engine";
import { z } from "zod";
import { DEFAULT_LIST, getPath, isRecord, listField, toList } from "./list-common";

/** Reads a field by path. When dotNotation is off, treats the path as a single literal key. */
function getField(item: unknown, path: string, dotNotation: boolean): unknown {
  if (path === "") return item;
  if (!dotNotation) {
    return isRecord(item) ? item[path] : undefined;
  }
  return getPath(item, path);
}

function compare(a: unknown, b: unknown): number {
  // Missing values go last.
  if (a === undefined || a === null) return b === undefined || b === null ? 0 : 1;
  if (b === undefined || b === null) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true });
}

/** Fisher–Yates shuffle. */
function shuffle<T>(items: T[], random: () => number): T[] {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const a = result[i] ?? (null as unknown as T);
    const b = result[j] ?? (null as unknown as T);
    result[i] = b;
    result[j] = a;
  }
  return result;
}

const DEFAULT_CODE = `// Compare two items (a, b). Return:
//  negative if a should come before b
//  positive if a should come after b
//  0 if they are equal
if (a.name < b.name) return -1;
if (a.name > b.name) return 1;
return 0;`;

const sortFieldSchema = z.object({
  fieldName: z.string().min(1),
  order: z.enum(["ascending", "descending"]).default("ascending"),
});

export default defineNode({
  type: "data.sort",
  label: "Sort",
  description: "Change items order",
  category: "data",
  icon: "ArrowUpDownIcon",
  config: z.object({
    list: listField,
    sortType: z
      .enum(["singleField", "multipleFields", "random", "code"])
      .default("singleField")
      .meta({
        title: "Sort Type",
        labels: {
          singleField: "Single Field",
          multipleFields: "Multiple Fields",
          random: "Random",
          code: "Code",
        },
        hints: {
          singleField: "Sort by one field",
          multipleFields: "Sort by several fields with priority",
          random: "Shuffle items in random order",
          code: "Write a custom JavaScript comparator",
        },
      }),
    // Path of the field to sort by, for example "user.age". Empty: sort the items themselves.
    field: z.string().default("").meta({ title: "Field Name" }),
    order: z
      .enum(["ascending", "descending"])
      .default("ascending")
      .meta({
        title: "Order",
        labels: { ascending: "Ascending", descending: "Descending" },
        hints: { ascending: "Smallest first, A to Z", descending: "Largest first, Z to A" },
      }),
    // Multi-field sort entries, tried in array order (first entry has highest priority).
    fields: z
      .array(sortFieldSchema)
      .default([])
      .meta({ title: "Fields", hint: "Sort by these fields in priority order (top first)" }),
    // Custom comparator body for code sort. The code can read `a` and `b`.
    code: z
      .string()
      .min(1)
      .max(SANDBOX_MAX_CODE_CHARS)
      .default(DEFAULT_CODE)
      .meta({ title: "Comparator Code", ui: "code" }),
    // When on, field paths like "user.name" are treated as a single literal key.
    disableDotNotation: z
      .boolean()
      .default(false)
      .meta({
        title: "Disable Dot Notation",
        hint: "Treat field names as literal keys (dots are not path separators)",
      }),
    timeoutMs: z
      .number()
      .int()
      .min(1)
      .max(SANDBOX_MAX_TIMEOUT_MS)
      .default(10_000)
      .meta({ title: "Timeout (ms)" }),
  }),
  defaultConfig: {
    list: DEFAULT_LIST,
    sortType: "singleField",
    field: "",
    order: "ascending",
    fields: [],
    code: DEFAULT_CODE,
    disableDotNotation: false,
    timeoutMs: 10_000,
  },
  // JavaScript code is not an expression. `{{ }}` in code stays as it is.
  rawConfigKeys: ["code"],
  ports: { in: ["in"], out: ["out"] },
  subtitle: (config) => {
    const t = config.sortType ?? "singleField";
    if (t === "singleField") return `${String(config.field || "item")} ${String(config.order ?? "ascending")}`;
    if (t === "multipleFields") {
      const fs = Array.isArray(config.fields) ? config.fields : [];
      return fs.length > 0 ? fs.map((f: { fieldName: string }) => f.fieldName).join(", ") : "no fields";
    }
    if (t === "random") return "random";
    return "code";
  },
  async run({ config, sandbox, signal, log }) {
    const items = toList(config.list);
    const dot = !config.disableDotNotation;

    if (config.sortType === "random") {
      return { port: "out", data: shuffle(items, Math.random) };
    }

    if (config.sortType === "code") {
      if (!sandbox) {
        throw new Error("Code sort cannot run here: the worker has no SANDBOX_URL");
      }
      // Wrap the user comparator into a full sort the sandbox runs.
      const wrappedCode = `
        const __items = $input;
        const __compare = (a, b) => {
          ${config.code}
        };
        return __items.slice().sort(__compare);
      `;
      const result = await sandbox.run(
        { code: wrappedCode, scope: { $input: items }, timeoutMs: config.timeoutMs },
        signal,
        log,
      );
      const data = Array.isArray(result) ? result : items;
      return { port: "out", data };
    }

    if (config.sortType === "multipleFields") {
      const fieldList = Array.isArray(config.fields) ? config.fields : [];
      if (fieldList.length === 0) {
        return { port: "out", data: [...items] };
      }
      const data = [...items].sort((x, y) => {
        for (const entry of fieldList) {
          const sign = entry.order === "descending" ? -1 : 1;
          const c = compare(getField(x, entry.fieldName, dot), getField(y, entry.fieldName, dot));
          if (c !== 0) return sign * c;
        }
        return 0;
      });
      return { port: "out", data };
    }

    // Default: singleField
    const sign = config.order === "descending" ? -1 : 1;
    const data = [...items].sort((x, y) =>
      sign * compare(getField(x, config.field, dot), getField(y, config.field, dot)),
    );
    return { port: "out", data };
  },
});
