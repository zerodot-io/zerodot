// SPDX-License-Identifier: AGPL-3.0-only
import { defineNode } from "@zerodot/engine";
import { z } from "zod";
import {
  type ConditionOptions,
  ConditionOptionsSchema,
  ConditionSchema,
  evaluateConditions,
} from "./condition-evaluator";

export const SWITCH_DEFAULT_PORT = "default";

/** The ports of a switch: one for each case/rule, then "default". */
function casePorts(config: Record<string, unknown>): string[] {
  const mode = config.mode;
  if (mode === "rules") {
    const rules = Array.isArray(config.rules) ? config.rules : [];
    return [...rules.map((_: unknown, i: number) => `rule${i}`), SWITCH_DEFAULT_PORT];
  }
  // Simple mode
  const cases = Array.isArray(config.cases)
    ? config.cases.filter((c): c is string => typeof c === "string" && c.length > 0)
    : [];
  return [...cases, SWITCH_DEFAULT_PORT];
}

const simpleConfig = z.object({
  mode: z.literal("simple").default("simple"),
  value: z.unknown().meta({ ui: "expression" }),
  // A case matches when the text of the value is the same as the case.
  cases: z
    .array(z.string().min(1))
    .min(1)
    .max(20)
    .refine((cases) => new Set(cases).size === cases.length, "Cases must be different")
    .refine((cases) => !cases.includes(SWITCH_DEFAULT_PORT), '"default" is reserved'),
});

const ruleConditionItemSchema = z.object({
  id: z.string().optional().meta({ ui: "hidden" }),
  ...ConditionOptionsSchema.shape,
  ...ConditionSchema.shape,
});

const ruleGroupItemSchema: z.ZodType<unknown> = z.lazy(() =>
  z.object({
    id: z.string().optional().meta({ ui: "hidden" }),
    combinator: z.enum(["and", "or"]).default("and"),
    conditions: z.array(z.union([ruleConditionItemSchema, ruleGroupItemSchema])).min(1),
  }),
);

const rulesConfig = z.object({
  mode: z.literal("rules"),
  rules: z
    .array(
      z.object({
        id: z.string().optional().meta({ ui: "hidden" }),
        combinator: z
          .enum(["and", "or"])
          .default("and")
          .meta({
            title: "Combinator",
            labels: { and: "AND", or: "OR" },
          }),
        conditions: z.array(z.union([ruleConditionItemSchema, ruleGroupItemSchema])).min(1),
        ignoreCase: ConditionOptionsSchema.shape.ignoreCase,
        looseTypeValidation: ConditionOptionsSchema.shape.looseTypeValidation,
      }),
    )
    .min(1)
    .max(20)
    .meta({
      title: "Rules",
      ui: "rules-builder",
    }),
  fallbackOutput: z
    .enum(["none", "extra", "first"])
    .default("none")
    .meta({
      title: "Fallback Output",
      labels: { none: "None", extra: "Extra Output", first: "Output 0" },
      hints: {
        none: "Ignore unmatched items",
        extra: "Send to a separate fallback output",
        first: "Send to the first output",
      },
    }),
  ignoreCase: ConditionOptionsSchema.shape.ignoreCase,
  looseTypeValidation: ConditionOptionsSchema.shape.looseTypeValidation,
});

const configSchema = z.discriminatedUnion("mode", [simpleConfig, rulesConfig]);

export default defineNode({
  type: "logic.switch",
  label: "Switch",
  description: "Route items to one of many outputs by rules",
  category: "logic",
  icon: "GitForkIcon",
  actions: [
    { label: "Simple (string match)", config: { mode: "simple" } },
    { label: "Rules (typed conditions)", config: { mode: "rules" } },
  ],
  config: configSchema,
  defaultConfig: { mode: "simple", value: "{{ $input.status }}", cases: ["200", "404"] },
  ports: { in: ["in"], out: [SWITCH_DEFAULT_PORT] },
  outPorts: casePorts,
  subtitle: (config) => {
    if (config.mode === "rules") {
      const rules = config.rules as { conditions: unknown[] }[];
      return `${rules.length} rule${rules.length !== 1 ? "s" : ""}`;
    }
    return casePorts(config).join(", ");
  },
  run: ({ config, input }) => {
    if (config.mode === "rules") {
      const opts: ConditionOptions = {
        ignoreCase: config.ignoreCase,
        looseTypeValidation: config.looseTypeValidation,
      };
      for (let i = 0; i < config.rules.length; i++) {
        const rule = config.rules[i];
        if (!rule) continue;
        const matches = evaluateConditions(
          { combinator: rule.combinator, conditions: rule.conditions },
          input,
          opts,
        );
        if (matches) {
          return { port: `rule${i}`, data: input };
        }
      }
      // No rule matched - handle fallback
      if (config.fallbackOutput === "first" && config.rules.length > 0) {
        return { port: "rule0", data: input };
      }
      // "none" or "extra" (extra goes to default port)
      return { port: SWITCH_DEFAULT_PORT, data: input };
    }
    // Simple mode (legacy)
    const text = typeof config.value === "string" ? config.value : JSON.stringify(config.value);
    const match = config.cases.find((c) => c === text);
    if (match) return { port: match, data: input };
    // No case matched - route to default port
    return { port: SWITCH_DEFAULT_PORT, data: input };
  },
});
