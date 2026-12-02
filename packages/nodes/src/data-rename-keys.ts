// SPDX-License-Identifier: AGPL-3.0-only
import { defineNode } from "@zerodot/engine";
import { z } from "zod";
import { isRecord } from "./list-common";

function rename(value: unknown, keys: Record<string, string>): unknown {
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [keys[key] ?? key, item]));
}

function renameWithRegex(
  value: unknown,
  patterns: Record<string, string>,
  replaceWith: string,
): unknown {
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, val]) => {
      for (const [pattern, replacement] of Object.entries(patterns)) {
        try {
          const regex = new RegExp(pattern);
          if (regex.test(key)) {
            // "Replace With" overrides everything. When it is empty, each pattern's own
            // new-name value is the replacement, so the rows mean the same in both modes.
            const to = replaceWith !== "" ? replaceWith : replacement;
            return [key.replace(regex, to), val];
          }
        } catch {
          /* invalid regex, skip */
        }
      }
      return [key, val];
    }),
  );
}

export default defineNode({
  type: "data.renameKeys",
  label: "Rename Keys",
  description: "Update item field names",
  category: "data",
  icon: "TextIcon",
  config: z.object({
    // Old name to new name. The input can be an object or a list of objects.
    keys: z.record(z.string(), z.string().min(1)),
    regex: z.boolean().default(false).meta({
      title: "Regular Expression",
      description: "Use regex patterns to match and rename keys",
      option: true,
    }),
    regexReplaceWith: z
      .string()
      .default("")
      .meta({
        title: "Replace With",
        description: "Replacement pattern. Use $1, $2 for capture groups.",
        option: true,
        showWhen: { regex: [true] },
      }),
  }),
  defaultConfig: { keys: {}, regex: false, regexReplaceWith: "" },
  ports: { in: ["in"], out: ["out"] },
  subtitle: (config) => {
    const count = isRecord(config.keys) ? Object.keys(config.keys).length : 0;
    return count === 1 ? "1 key" : `${count} keys`;
  },
  run: ({ config, input }) => {
    const transform = (value: unknown) =>
      config.regex
        ? renameWithRegex(value, config.keys, config.regexReplaceWith)
        : rename(value, config.keys);

    return {
      port: "out",
      data: Array.isArray(input) ? input.map(transform) : transform(input),
    };
  },
});
