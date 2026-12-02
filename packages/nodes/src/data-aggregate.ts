// SPDX-License-Identifier: AGPL-3.0-only
import { defineNode } from "@zerodot/engine";
import { z } from "zod";
import { DEFAULT_LIST, getPath, isRecord, listField, toList } from "./list-common";

const individualFieldsConfig = z.object({
  mode: z.literal("individualFields").default("individualFields"),
  list: listField,
  fields: z
    .array(
      z.object({
        field: z.string().min(1),
        renameField: z.string().optional().meta({ title: "Rename Field" }),
      }),
    )
    .default([]),
  // Name of the field that holds the items when no fields are listed. Keeps the shape of the
  // old node, which always wrapped the list under `outputField`.
  outputField: z.string().min(1).default("data").meta({
    title: "Output Field",
    description: "Field that holds all items when no fields are listed",
    option: true,
  }),
  skipMissing: z.boolean().default(false),
});

const allItemDataConfig = z.object({
  mode: z.literal("allItemData"),
  list: listField,
  outputField: z.string().min(1).default("data").meta({
    title: "Output Field",
    description: "Field that holds the collected values",
  }),
  include: z
    .enum(["all", "specified", "except"])
    .default("all")
    .meta({
      title: "Include Fields",
      labels: { all: "All Fields", specified: "Specified Fields", except: "All Fields Except" },
    }),
  fieldsToInclude: z
    .array(z.string())
    .default([])
    .meta({
      title: "Fields to Include",
      description: "Top-level field names to collect",
      showWhen: { include: ["specified"] },
    }),
  fieldsToExclude: z
    .array(z.string())
    .default([])
    .meta({
      title: "Fields to Exclude",
      description: "Top-level field names to skip",
      showWhen: { include: ["except"] },
    }),
  mergeLists: z.boolean().default(false).meta({
    title: "Merge Lists",
    description: "Spread array values into the collected list instead of nesting them",
    option: true,
  }),
  keepMissingAndNull: z.boolean().default(false).meta({
    title: "Keep Missing and Null",
    description: "Keep items that miss the field or hold null instead of skipping them",
    option: true,
  }),
});

/** Normalize legacy configs (no `mode`, `fields` as string[]) into the discriminated union shape. */
function normalizeAggregateConfig(val: unknown): unknown {
  if (!val || typeof val !== "object") return val;
  const v = val as Record<string, unknown>;
  if ("mode" in v) return v;
  const fields = Array.isArray(v.fields)
    ? v.fields.map((f) => (typeof f === "string" ? { field: f } : f))
    : v.fields;
  return { ...v, mode: "individualFields", fields };
}

const configSchema = z.preprocess(
  normalizeAggregateConfig,
  z.discriminatedUnion("mode", [individualFieldsConfig, allItemDataConfig]),
);

export default defineNode({
  type: "data.aggregate",
  label: "Aggregate",
  description: "Combine a field from many items into a list in a single item",
  category: "data",
  icon: "GitMergeIcon",
  actions: [
    { label: "Individual Fields", config: { mode: "individualFields" } },
    { label: "All Item Data", config: { mode: "allItemData" } },
  ],
  config: configSchema,
  defaultConfig: {
    mode: "individualFields",
    list: DEFAULT_LIST,
    fields: [],
    outputField: "data",
    skipMissing: false,
  },
  ports: { in: ["in"], out: ["out"] },
  subtitle: (config) => {
    if (config.mode === "allItemData") return "all item data";
    // The canvas passes the raw config: legacy nodes hold `fields` as a string array.
    const fields = Array.isArray(config.fields) ? config.fields : [];
    if (fields.length === 0) return "all items";
    return fields
      .map((f) =>
        typeof f === "string" ? f : isRecord(f) ? String(f.renameField ?? f.field ?? "") : "",
      )
      .join(", ");
  },
  run: ({ config }) => {
    if (config.mode === "allItemData") return runAllItemData(config);
    return runIndividualFields(config);
  },
});

function runIndividualFields(config: {
  list: unknown;
  fields: { field: string; renameField?: string }[];
  outputField: string;
  skipMissing: boolean;
}) {
  const list = toList(config.list);
  if (config.fields.length === 0) return { port: "out", data: { [config.outputField]: list } };
  const data: Record<string, unknown[]> = {};
  for (const { field, renameField } of config.fields) {
    const outKey = renameField || field;
    const values = list.map((item) => getPath(item, field));
    data[outKey] = config.skipMissing
      ? values.filter((v) => v !== undefined && v !== null)
      : values;
  }
  return { port: "out", data };
}

function runAllItemData(config: {
  list: unknown;
  outputField: string;
  include: "all" | "specified" | "except";
  fieldsToInclude: string[];
  fieldsToExclude: string[];
  mergeLists: boolean;
  keepMissingAndNull: boolean;
}) {
  const list = toList(config.list);
  const merged: Record<string, unknown[]> = {};

  for (const item of list) {
    if (!isRecord(item)) continue;
    const keys = Object.keys(item);
    for (const key of keys) {
      if (config.include === "specified" && !config.fieldsToInclude.includes(key)) continue;
      if (config.include === "except" && config.fieldsToExclude.includes(key)) continue;

      const value = item[key];

      if (!config.keepMissingAndNull && (value === undefined || value === null)) continue;

      if (!merged[key]) merged[key] = [];
      if (config.mergeLists && Array.isArray(value)) {
        merged[key].push(...value);
      } else {
        merged[key].push(value);
      }
    }
  }

  return { port: "out", data: { [config.outputField]: merged } };
}
