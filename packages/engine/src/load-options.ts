// SPDX-License-Identifier: AGPL-3.0-only
import { z } from "zod";
import {
  type ConfigPath,
  LOAD_OPTIONS_MAX,
  type LoadedOption,
  type LoadOptionsResult,
  type NodeDefinition,
} from "./node";

/**
 * The meta of a config field whose options load from a service (SDK 1.7). Set it with
 * `.meta({ loadOptions: "getOwners" } satisfies LoadOptionsField)` on a `z.string()`, a
 * `z.number()`, or a `z.array()` of them (the user then picks more than one).
 */
export type LoadOptionsField = {
  /** The name of the loader in `loadOptions` of the node. */
  loadOptions: string;
  /**
   * Config paths that the loader reads. The editor loads again when one changes. "a.b" starts
   * at the top of the config; ".b" starts next to the field (the same object or list item).
   */
  dependsOn?: string[];
  /**
   * The loader reads `ctx.search`, so the service searches. Without it, the editor searches in
   * the options that it loaded.
   */
  searchable?: boolean;
  /**
   * A regular expression with one group. When the user pastes text that matches (for example
   * the address of the item), the editor keeps the text of the group (the ID).
   */
  urlPattern?: string;
};

/** The loaded list as the editor gets it. */
export type LoadedOptionsPage = { options: LoadedOption[]; nextCursor: string | null };

const optionSchema = z.object({
  label: z.coerce.string(),
  value: z.union([z.string(), z.number()]),
  description: z.string().optional().catch(undefined),
});

/**
 * Checks what a loader returned and makes it one shape. Options without a string or number
 * value are dropped. At most `LOAD_OPTIONS_MAX` options stay.
 */
export function normalizeLoadedOptions(result: LoadOptionsResult | unknown): LoadedOptionsPage {
  const list = Array.isArray(result)
    ? result
    : result &&
        typeof result === "object" &&
        Array.isArray((result as { options?: unknown }).options)
      ? (result as { options: unknown[] }).options
      : null;
  if (!list) throw new Error("The options loader did not return a list");
  const options: LoadedOption[] = [];
  for (const item of list) {
    const parsed = optionSchema.safeParse(item);
    if (!parsed.success) continue;
    const { label, value, description } = parsed.data;
    options.push(description ? { label, value, description } : { label, value });
    if (options.length >= LOAD_OPTIONS_MAX) break;
  }
  const cursor = Array.isArray(result) ? null : (result as { nextCursor?: unknown }).nextCursor;
  return {
    options,
    nextCursor: typeof cursor === "string" && cursor !== "" ? cursor : null,
  };
}

type JsonProp = {
  type?: unknown;
  properties?: Record<string, JsonProp>;
  items?: JsonProp;
  loadOptions?: unknown;
  dependsOn?: unknown;
  urlPattern?: unknown;
  anyOf?: JsonProp[];
};

/**
 * The path of a `dependsOn` entry, for the field at `fieldPath`. A dotted path ("a.b") starts at
 * the top of the config. A path that starts with "." starts next to the field: in the same
 * object or the same list item. A part that is a whole number is a list index.
 */
export function dependsOnPath(dependsOn: string, fieldPath: ConfigPath): ConfigPath {
  const relative = dependsOn.startsWith(".");
  const parts = (relative ? dependsOn.slice(1) : dependsOn)
    .split(".")
    .filter((part) => part !== "")
    .map((part) => (/^\d+$/.test(part) ? Number(part) : part));
  return relative ? [...fieldPath.slice(0, -1), ...parts] : parts;
}

/** The value at `path` in a config, or undefined. */
export function configValue(config: unknown, path: ConfigPath): unknown {
  let current: unknown = config;
  for (const part of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string | number, unknown>)[part];
  }
  return current;
}

/** The field itself, without the `anyOf` of an optional or nullable field. */
function fieldOf(prop: JsonProp): JsonProp {
  if (prop.anyOf === undefined) return prop;
  const real = prop.anyOf.find((one) => one.type !== "null") ?? prop;
  return { ...real, ...prop, anyOf: undefined };
}

/** The properties of an object field, or of the items of a list of objects. */
function childrenOf(prop: JsonProp): Record<string, JsonProp> | undefined {
  const field = fieldOf(prop);
  if (field.properties) return field.properties;
  const items = field.items && fieldOf(field.items);
  return items?.properties;
}

/** True when the schema has a field at this path (list indexes are skipped). */
function schemaHas(properties: Record<string, JsonProp>, path: ConfigPath): boolean {
  let level: Record<string, JsonProp> | undefined = properties;
  const keys = path.filter((part): part is string => typeof part === "string");
  for (const [index, key] of keys.entries()) {
    const prop: JsonProp | undefined = level?.[key];
    if (!prop) return false;
    if (index < keys.length - 1) level = childrenOf(prop);
  }
  return keys.length > 0;
}

/**
 * Problems of the field meta for options loaders, at any depth: a name with no loader, a
 * `dependsOn` path that is not in the config, or a `urlPattern` that is not a valid regular
 * expression. Empty when it is fine. Call it in the tests of a node package.
 */
export function loadOptionsProblems(
  definition: Pick<NodeDefinition, "type" | "config" | "loadOptions">,
): string[] {
  let schema: { properties?: Record<string, JsonProp> };
  try {
    schema = z.toJSONSchema(definition.config, { io: "input", unrepresentable: "any" }) as {
      properties?: Record<string, JsonProp>;
    };
  } catch {
    return [];
  }
  const root = schema.properties ?? {};
  const loaders = definition.loadOptions ?? {};
  const problems: string[] = [];
  const check = (properties: Record<string, JsonProp>, prefix: string[]) => {
    for (const [key, raw] of Object.entries(properties)) {
      const prop = fieldOf(raw);
      const path = [...prefix, key];
      const children = childrenOf(prop);
      if (children) check(children, path);
      if (prop.loadOptions === undefined) continue;
      const at = `${definition.type}: field "${path.join(".")}"`;
      if (typeof prop.loadOptions !== "string" || !Object.hasOwn(loaders, prop.loadOptions)) {
        problems.push(
          `${at} names the options loader "${String(prop.loadOptions)}", which the node does not have`,
        );
      }
      if (prop.dependsOn !== undefined) {
        const entries = Array.isArray(prop.dependsOn) ? prop.dependsOn : [prop.dependsOn];
        for (const other of entries) {
          if (typeof other !== "string" || !schemaHas(root, dependsOnPath(other, path))) {
            problems.push(`${at} depends on "${String(other)}", which is not in the config`);
          }
        }
      }
      if (prop.urlPattern !== undefined) {
        try {
          new RegExp(String(prop.urlPattern));
        } catch {
          problems.push(`${at} has a urlPattern that is not a valid regular expression`);
        }
      }
    }
  };
  check(root, []);
  for (const name of Object.keys(loaders)) {
    if (typeof loaders[name] !== "function") {
      problems.push(`${definition.type}: the options loader "${name}" is not a function`);
    }
  }
  return problems;
}

/**
 * The text that the editor keeps for a pasted value: the first group of `urlPattern` when the
 * text matches, else the text as it is.
 */
export function idFromText(text: string, urlPattern: string | undefined): string {
  if (!urlPattern) return text;
  try {
    const match = new RegExp(urlPattern).exec(text);
    return match?.[1] ?? text;
  } catch {
    return text;
  }
}

const hasExpression = (value: unknown) => typeof value === "string" && value.includes("{{");

/**
 * Config values that a loader may read, at any depth: values that are expressions are left out.
 * A list of plain values with an expression in it is left out. A list of objects keeps its
 * indexes, so `ctx.path` still points at the right item.
 */
export function plainConfigValues(config: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    const plain = plainValue(value);
    if (plain !== undefined) out[key] = plain;
  }
  return out;
}

function plainValue(value: unknown): unknown {
  if (hasExpression(value)) return undefined;
  if (Array.isArray(value)) {
    if (value.some(hasExpression)) return undefined;
    return value.map((item) =>
      item !== null && typeof item === "object" && !Array.isArray(item)
        ? plainConfigValues(item as Record<string, unknown>)
        : item,
    );
  }
  if (value !== null && typeof value === "object") {
    return plainConfigValues(value as Record<string, unknown>);
  }
  return value;
}
