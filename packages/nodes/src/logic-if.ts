// SPDX-License-Identifier: AGPL-3.0-only
import { defineNode, resolveTemplate } from "@zerodot/engine";
import { z } from "zod";
import {
  type ConditionOptions,
  ConditionOptionsSchema,
  ConditionSchema,
  evaluateConditions,
} from "./condition-evaluator";

/**
 * Many conditions joined by AND or OR. Each item is an expression, for example
 * `{{ $input.status == 200 }}`. A single condition can be the expression alone.
 */
export type ConditionGroup = { combinator: "and" | "or"; conditions: unknown[] };

export function isConditionGroup(value: unknown): value is ConditionGroup {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const group = value as Record<string, unknown>;
  return (
    (group.combinator === "and" || group.combinator === "or") && Array.isArray(group.conditions)
  );
}

const isBlank = (item: unknown) => typeof item === "string" && item.trim() === "";

/**
 * True or false for a legacy condition group. The config is already resolved: a value, or a group
 * of values. AND: every item is true. OR: one item is true. A blank item is skipped.
 * A group with no items is false, the same as a missing condition.
 * An object that is not a valid group is an error.
 */
export function evaluateCondition(condition: unknown): boolean {
  if (condition === null || typeof condition !== "object") return Boolean(condition);
  if (!isConditionGroup(condition)) {
    throw new Error(
      'The condition is not valid. Use { "combinator": "and" | "or", "conditions": [...] }.',
    );
  }
  const items = condition.conditions.filter((item) => !isBlank(item));
  if (items.length === 0) return false;
  return condition.combinator === "or" ? items.some(Boolean) : items.every(Boolean);
}

const conditionItemSchema = z.object({
  id: z.string().optional().meta({ ui: "hidden" }),
  ...ConditionOptionsSchema.shape,
  ...ConditionSchema.shape,
});

const groupItemSchema: z.ZodType<any> = z.lazy(() =>
  z.object({
    id: z.string().optional().meta({ ui: "hidden" }),
    combinator: z.enum(["and", "or"]).default("and"),
    conditions: z
      .array(z.union([conditionItemSchema, groupItemSchema]))
      .min(1),
  }),
);

const typedConditionConfig = z.object({
  mode: z.literal("typed").meta({ ui: "hidden" }),
  combinator: z
    .enum(["and", "or"])
    .default("and")
    .meta({
      title: "Combinator",
      labels: { and: "AND", or: "OR" },
      hints: {
        and: "All conditions must be true",
        or: "At least one condition must be true",
      },
    }),
  conditions: z
    .array(z.union([conditionItemSchema, groupItemSchema]))
    .min(1)
    .meta({
      title: "Conditions",
      ui: "condition-builder",
    }),
  ignoreCase: ConditionOptionsSchema.shape.ignoreCase,
  looseTypeValidation: ConditionOptionsSchema.shape.looseTypeValidation,
});

const legacyConfig = z.object({
  // An expression, for example {{ $input.status == 200 }}, or a group of them.
  condition: z.unknown().meta({ ui: "condition" }),
});

const configSchema = z.discriminatedUnion("mode", [
  typedConditionConfig.extend({ mode: z.literal("typed") }),
  legacyConfig.extend({ mode: z.literal("expression").default("expression") }),
]);

export default defineNode({
  type: "logic.if",
  label: "If",
  description: "Split items into true and false paths",
  category: "logic",
  icon: "GitBranchIcon",
  actions: [
    { label: "Expression (legacy)", config: { mode: "expression" } },
    { label: "Condition Builder", config: { mode: "typed" } },
  ],
  config: configSchema,
  defaultConfig: { mode: "expression", condition: "{{ $input.status == 200 }}" },
  ports: { in: ["in"], out: ["true", "false"] },
  subtitle: (config) => {
    if (config.mode === "typed") {
      const conditions = config.conditions as {
        field: string;
        operator: string;
        value?: unknown;
      }[];
      if (!conditions || conditions.length === 0) return undefined;
      const first = conditions[0] as { field: string; operator: string; value?: unknown };
      const label = first.field
        ? `${first.field} ${first.operator}${first.value !== undefined ? ` ${first.value}` : ""}`
        : `${first.operator}${first.value !== undefined ? ` ${first.value}` : ""}`;
      return conditions.length > 1 ? `${label} (+${conditions.length - 1})` : label;
    }
    const { condition } = config as { condition: unknown };
    if (typeof condition === "string") return condition;
    if (!isConditionGroup(condition)) return undefined;
    const [first, ...rest] = condition.conditions.filter((item) => !isBlank(item));
    if (typeof first !== "string") return undefined;
    return rest.length > 0 ? `${first} (+${rest.length})` : first;
  },
  run: ({ config, input, scope }) => {
    if (config.mode === "typed") {
      const opts: ConditionOptions = {
        ignoreCase: config.ignoreCase,
        looseTypeValidation: config.looseTypeValidation,
      };
      const result = evaluateConditions(
        { combinator: config.combinator, conditions: config.conditions },
        input,
        opts,
      );
      return { port: result ? "true" : "false", data: input };
    }
    // Legacy expression mode
    const condition = (config as { condition: unknown }).condition;
    // Resolve expressions in legacy condition strings
    let resolved: unknown;
    if (typeof condition === "string" && condition.includes("{{")) {
      resolved = resolveTemplate(condition, { ...scope, $input: input });
    } else if (isConditionGroup(condition)) {
      resolved = {
        combinator: condition.combinator,
        conditions: condition.conditions.map((item) =>
          typeof item === "string" && item.includes("{{")
            ? resolveTemplate(item, { ...scope, $input: input })
            : item,
        ),
      };
    } else {
      resolved = condition;
    }
    return { port: evaluateCondition(resolved) ? "true" : "false", data: input };
  },
});
