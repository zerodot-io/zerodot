// SPDX-License-Identifier: AGPL-3.0-only
import { defineNode } from "@zerodot/engine";
import { z } from "zod";
import { DEFAULT_LIST, getPath, isRecord, listField, toList } from "./list-common";

/** Read a field by path, or as a literal key when dot notation is disabled. */
function readField(item: unknown, path: string, dotNotation: boolean): unknown {
  if (!isRecord(item)) return undefined;
  if (!dotNotation) return getPath(item, path);
  return path in item ? item[path] : undefined;
}

/** Build a comparison key for an item using the given fields and read mode. */
function comparisonKey(
  item: unknown,
  fields: string[],
  dotNotation: boolean,
  compare: "allFields" | "allFieldsExcept" | "selectedFields",
): string {
  if (compare === "allFields" && fields.length === 0) {
    return JSON.stringify(item);
  }
  if (compare === "allFieldsExcept" && isRecord(item)) {
    const exclude = new Set(fields);
    const filtered = Object.fromEntries(Object.entries(item).filter(([k]) => !exclude.has(k)));
    return JSON.stringify(filtered);
  }
  if (compare === "selectedFields" || compare === "allFieldsExcept") {
    return JSON.stringify(fields.map((f) => readField(item, f, dotNotation) ?? null));
  }
  // allFields with fields (treat like selectedFields)
  return JSON.stringify(fields.map((f) => readField(item, f, dotNotation) ?? null));
}

/** Pick only the listed fields from an item. */
function pickFields(
  item: unknown,
  fields: string[],
  dotNotation: boolean,
): Record<string, unknown> {
  if (!isRecord(item)) return {};
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    out[f] = readField(item, f, dotNotation);
  }
  return out;
}

/** Return all fields except the listed ones. */
function omitFields(item: unknown, fields: string[]): Record<string, unknown> {
  if (!isRecord(item)) return {};
  const exclude = new Set(fields);
  return Object.fromEntries(Object.entries(item).filter(([k]) => !exclude.has(k)));
}

export default defineNode({
  type: "data.removeDuplicates",
  label: "Remove Duplicates",
  description: "Delete items with matching field values",
  category: "data",
  icon: "CopyXIcon",
  config: z.object({
    list: listField,
    compare: z
      .enum(["allFields", "allFieldsExcept", "selectedFields"])
      .default("allFields")
      .meta({
        title: "Compare",
        labels: {
          allFields: "All Fields",
          allFieldsExcept: "All Fields Except",
          selectedFields: "Selected Fields",
        },
      }),
    fields: z.array(z.string().min(1)).default([]),
    disableDotNotation: z.boolean().default(false).meta({
      title: "Disable Dot Notation",
      option: true,
    }),
    removeOtherFields: z.boolean().default(false).meta({
      title: "Remove Other Fields",
      option: true,
      description: "Only keep the fields used for comparison",
    }),
  }),
  defaultConfig: { list: DEFAULT_LIST, fields: [] },
  ports: { in: ["in"], out: ["out"] },
  subtitle: (config) => {
    const fields = Array.isArray(config.fields) ? config.fields : [];
    if (config.compare === "allFieldsExcept" && fields.length > 0) {
      return `all except ${fields.join(", ")}`;
    }
    if (fields.length > 0) return fields.join(", ");
    return "all fields";
  },
  run: ({ config }) => {
    const list = toList(config.list);
    const dotNotation = !config.disableDotNotation;
    const { compare, fields, removeOtherFields } = config;

    // Determine effective comparison mode and fields
    let effectiveCompare = compare;
    const effectiveFields = fields;

    // Backward compat: if compare is "allFields" but fields are set, treat as "selectedFields"
    if (compare === "allFields" && fields.length > 0) {
      effectiveCompare = "selectedFields";
    }

    const seen = new Set<string>();
    const data = list.filter((item) => {
      const key = comparisonKey(item, effectiveFields, dotNotation, effectiveCompare);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    if (!removeOtherFields) return { port: "out", data };

    // When removeOtherFields is true, output items only contain the comparison fields
    const cleaned = data.map((item) => {
      if (effectiveCompare === "allFieldsExcept") return omitFields(item, effectiveFields);
      if (effectiveFields.length > 0) return pickFields(item, effectiveFields, dotNotation);
      return item; // allFields with no fields → keep everything
    });

    return { port: "out", data: cleaned };
  },
});
