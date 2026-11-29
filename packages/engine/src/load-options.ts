// SPDX-License-Identifier: AGPL-3.0-only
import { z } from "zod";
import {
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
  /** Top-level config keys that the loader reads. The editor loads again when one changes. */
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
  items?: JsonProp;
  loadOptions?: unknown;
  dependsOn?: unknown;
  urlPattern?: unknown;
  anyOf?: JsonProp[];
};

/** The meta of a field, also when the field is optional or nullable (an `anyOf`). */
function loadMetaOf(prop: JsonProp): JsonProp | undefined {
  if (prop.loadOptions !== undefined) return prop;
  return prop.anyOf?.find((one) => one.loadOptions !== undefined);
}

/**
 * Problems of the field meta for options loaders: a name with no loader, a `dependsOn` key that
 * is not in the config, or a `urlPattern` that is not a valid regular expression. Empty when it
 * is fine. Call it in the tests of a node package.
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
  const properties = schema.properties ?? {};
  const problems: string[] = [];
  for (const [key, prop] of Object.entries(properties)) {
    const meta = loadMetaOf(prop);
    if (!meta) continue;
    const at = `${definition.type}: field "${key}"`;
    const loaders = definition.loadOptions ?? {};
    if (typeof meta.loadOptions !== "string" || !Object.hasOwn(loaders, meta.loadOptions)) {
      problems.push(
        `${at} names the options loader "${String(meta.loadOptions)}", which the node does not have`,
      );
    }
    if (meta.dependsOn !== undefined) {
      const keys = Array.isArray(meta.dependsOn) ? meta.dependsOn : [meta.dependsOn];
      for (const other of keys) {
        if (typeof other !== "string" || !(other in properties)) {
          problems.push(`${at} depends on "${String(other)}", which is not in the config`);
        }
      }
    }
    if (meta.urlPattern !== undefined) {
      try {
        new RegExp(String(meta.urlPattern));
      } catch {
        problems.push(`${at} has a urlPattern that is not a valid regular expression`);
      }
    }
  }
  for (const name of Object.keys(definition.loadOptions ?? {})) {
    if (typeof definition.loadOptions?.[name] !== "function") {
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

/** Config values that a loader may read: values that are expressions are left out. */
export function plainConfigValues(config: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    if (typeof value === "string" && value.includes("{{")) continue;
    if (
      Array.isArray(value) &&
      value.some((one) => typeof one === "string" && one.includes("{{"))
    ) {
      continue;
    }
    out[key] = value;
  }
  return out;
}
