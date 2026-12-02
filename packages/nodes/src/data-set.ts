// SPDX-License-Identifier: AGPL-3.0-only
import { defineNode, resolveTemplate } from "@zerodot/engine";
import { z } from "zod";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Set a value at a dot-notated path, creating intermediate objects as needed.
 * E.g. setByPath({}, "a.b.c", 1) => { a: { b: { c: 1 } } }
 */
function setByPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split(".");
  let current: Record<string, unknown> = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (part === undefined) break;
    const next = current[part];
    if (!isRecord(next)) {
      current[part] = {};
      current = current[part] as Record<string, unknown>;
    } else {
      // Shallow-clone so we don't mutate shared input references
      current[part] = { ...next };
      current = current[part] as Record<string, unknown>;
    }
  }
  const last = parts[parts.length - 1];
  if (last !== undefined) current[last] = value;
}

/**
 * Pick only the listed keys from an object.
 */
function pickFields(
  input: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (key in input) out[key] = input[key];
  }
  return out;
}

/**
 * Omit the listed keys from an object.
 */
function omitFields(
  input: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const exclude = new Set(keys);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(input)) {
    if (!exclude.has(key)) out[key] = input[key];
  }
  return out;
}

/**
 * Apply the set-fields to a target object, honoring dot-notation mode.
 */
function applyFields(
  target: Record<string, unknown>,
  fields: Record<string, unknown>,
  supportDotNotation: boolean,
): Record<string, unknown> {
  if (!supportDotNotation) {
    return { ...target, ...fields };
  }
  // Clone target shallowly so dot-notation nesting doesn't mutate the input
  const out: Record<string, unknown> = { ...target };
  for (const [key, value] of Object.entries(fields)) {
    if (key.includes(".")) {
      setByPath(out, key, value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

type IncludeMode = "allInputFields" | "noInputFields" | "specifiedFields" | "allFieldsExcept";

/**
 * Build the final output object by combining the (possibly filtered) input
 * with the new fields, according to includeInOutput.
 */
function buildOutput(args: {
  input: unknown;
  newFields: Record<string, unknown>;
  includeInOutput: IncludeMode;
  fieldsToInclude: readonly string[];
  fieldsToExclude: readonly string[];
  supportDotNotation: boolean;
}): Record<string, unknown> {
  const {
    input,
    newFields,
    includeInOutput,
    fieldsToInclude,
    fieldsToExclude,
    supportDotNotation,
  } = args;
  const inputObj = isRecord(input) ? input : {};

  let base: Record<string, unknown>;
  switch (includeInOutput) {
    case "allInputFields":
      base = { ...inputObj };
      break;
    case "noInputFields":
      base = {};
      break;
    case "specifiedFields":
      base = pickFields(inputObj, fieldsToInclude);
      break;
    case "allFieldsExcept":
      base = omitFields(inputObj, fieldsToExclude);
      break;
    default:
      base = { ...inputObj };
  }

  return applyFields(base, newFields, supportDotNotation);
}

/**
 * Parse a JSON string, returning undefined on failure so callers can decide
 * how to react.
 */
function safeJsonParse(text: string): unknown | undefined {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const includeInOutputField = z
  .enum(["allInputFields", "noInputFields", "specifiedFields", "allFieldsExcept"])
  .default("allInputFields")
  .meta({
    title: "Include in Output",
    description: "Choose which input fields are kept in the output",
    labels: {
      allInputFields: "All Input Fields",
      noInputFields: "No Input Fields",
      specifiedFields: "Specified Fields Only",
      allFieldsExcept: "All Fields Except",
    },
  });

const fieldsToIncludeField = z.array(z.string()).default([]).meta({
  title: "Fields to Include",
  description: "Input field names to keep in the output (when mode is 'Specified Fields Only')",
});

const fieldsToExcludeField = z.array(z.string()).default([]).meta({
  title: "Fields to Exclude",
  description: "Input field names to drop from the output (when mode is 'All Fields Except')",
});

const duplicateItemField = z.boolean().default(false).meta({
  title: "Duplicate Item",
  description: "Emit multiple copies of the output item",
});

const countField = z.number().int().min(1).max(100).default(1).meta({
  title: "Count",
  description: "Number of duplicates to emit (total copies = count + 1)",
});

const manualConfig = z.object({
  mode: z.literal("manual").default("manual"),
  fields: z.record(z.string(), z.unknown()).meta({
    title: "Fields to Set",
    description: "Field names and values to add. Values can use expressions.",
  }),
  includeInOutput: includeInOutputField,
  fieldsToInclude: fieldsToIncludeField,
  fieldsToExclude: fieldsToExcludeField,
  supportDotNotation: z.boolean().default(false).meta({
    title: "Support Dot Notation",
    description: 'Treat field names like "a.b.c" as nested paths and create intermediate objects',
  }),
  ignoreTypeConversionErrors: z.boolean().default(false).meta({
    title: "Ignore Type Conversion Errors",
    description: "Skip values that fail type conversion instead of throwing",
  }),
  duplicateItem: duplicateItemField,
  count: countField,
});

const jsonConfig = z.object({
  mode: z.literal("json"),
  jsonOutput: z.string().meta({
    title: "JSON Output",
    description: "Raw JSON to emit as the output item. Supports expressions.",
    ui: "code",
  }),
  includeInOutput: includeInOutputField,
  fieldsToInclude: fieldsToIncludeField,
  fieldsToExclude: fieldsToExcludeField,
  duplicateItem: duplicateItemField,
  count: countField,
});

const configShape = z.discriminatedUnion("mode", [manualConfig, jsonConfig]);

/**
 * Normalize legacy configs (no `mode`, with `keepInput`) to the new schema.
 * `keepInput: true` maps to includeInOutput "allInputFields",
 * `keepInput: false` maps to "noInputFields".
 */
function normalizeLegacyConfig(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;

  const mode = raw.mode;
  // Already has a known mode -> validate as-is
  if (mode === "manual" || mode === "json") return raw;

  // Legacy shape: no mode, has fields/keepInput -> treat as manual
  const legacy: Record<string, unknown> = { ...raw, mode: "manual" };
  if (typeof legacy.keepInput === "boolean" && !("includeInOutput" in legacy)) {
    legacy.includeInOutput = legacy.keepInput ? "allInputFields" : "noInputFields";
  }
  // Drop the legacy key so it doesn't leak into the parsed config
  delete legacy.keepInput;
  return legacy;
}

// Normalize before validating so legacy `keepInput` configs keep working on every path that
// goes through the schema (the engine parses node configs before running them, which would
// otherwise apply the `includeInOutput` default and silently drop `keepInput`).
const configSchema = z.preprocess(normalizeLegacyConfig, configShape);

export default defineNode({
  type: "data.set",
  label: "Edit Fields",
  description: "Add or change fields on each item",
  category: "data",
  icon: "PencilEdit01Icon",
  actions: [
    { label: "Manual Mapping", config: { mode: "manual" } },
    { label: "JSON Output", config: { mode: "json" } },
  ],
  config: configSchema,
  defaultConfig: {
    mode: "manual",
    fields: {},
    includeInOutput: "allInputFields",
    fieldsToInclude: [],
    fieldsToExclude: [],
    supportDotNotation: false,
    ignoreTypeConversionErrors: false,
    duplicateItem: false,
    count: 1,
  },
  rawConfigKeys: ["jsonOutput"],
  ports: { in: ["in"], out: ["out"] },
  subtitle: (config) => {
    const parsed = configSchema.safeParse(config);
    if (!parsed.success) return undefined;
    const normalized = parsed.data;
    if (normalized.mode === "json") {
      return "JSON";
    }
    const count = isRecord(normalized.fields) ? Object.keys(normalized.fields).length : 0;
    return count === 1 ? "1 field" : `${count} fields`;
  },
  run: ({ config, input, scope }) => {
    const normalized = configSchema.parse(config);

    let newFields: Record<string, unknown>;
    if (normalized.mode === "json") {
      // `jsonOutput` is a raw config key, so the engine does not resolve its expressions.
      // Resolve here, the way the legacy IF condition does.
      const raw = normalized.jsonOutput ?? "";
      const text = raw.includes("{{") ? resolveTemplate(raw, { ...scope, $input: input }) : raw;
      const parsed = typeof text === "string" ? safeJsonParse(text) : text;
      if (!isRecord(parsed)) {
        // If the JSON doesn't parse to an object, wrap it under a `value` key
        // so the output remains a record. This matches n8n's behavior of
        // emitting the parsed value directly when possible.
        newFields = parsed === undefined ? {} : { value: parsed };
      } else {
        newFields = parsed;
      }
    } else {
      newFields = (normalized.fields ?? {}) as Record<string, unknown>;
      if (normalized.ignoreTypeConversionErrors) {
        // Best-effort: drop values that are functions or otherwise non-serializable.
        const cleaned: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(newFields)) {
          if (typeof v === "function") continue;
          cleaned[k] = v;
        }
        newFields = cleaned;
      }
    }

    const output = buildOutput({
      input,
      newFields,
      includeInOutput: normalized.includeInOutput,
      fieldsToInclude: normalized.fieldsToInclude,
      fieldsToExclude: normalized.fieldsToExclude,
      supportDotNotation: normalized.mode === "manual" ? normalized.supportDotNotation : false,
    });

    if (normalized.duplicateItem) {
      const copies: Record<string, unknown>[] = [];
      // Total copies = count + 1 (original + duplicates)
      const total = normalized.count + 1;
      for (let i = 0; i < total; i++) {
        copies.push({ ...output });
      }
      return { port: "out", data: copies };
    }

    return { port: "out", data: output };
  },
});
