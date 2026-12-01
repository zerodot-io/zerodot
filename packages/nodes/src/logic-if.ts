// SPDX-License-Identifier: AGPL-3.0-only
import { defineNode } from "@zerodot/engine";
import { z } from "zod";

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
 * True or false for a condition. The config is already resolved: a value, or a group of
 * values. AND: every item is true. OR: one item is true. A blank item is skipped.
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

export default defineNode({
  type: "logic.if",
  label: "If",
  description: "Split items into true and false paths",
  category: "logic",
  icon: "GitBranchIcon",
  config: z.object({
    // An expression, for example {{ $input.status == 200 }}, or a group of them.
    condition: z.unknown().meta({ ui: "condition" }),
  }),
  defaultConfig: { condition: "{{ $input.status == 200 }}" },
  ports: { in: ["in"], out: ["true", "false"] },
  subtitle: (config) => {
    const { condition } = config;
    if (typeof condition === "string") return condition;
    if (!isConditionGroup(condition)) return undefined;
    const [first, ...rest] = condition.conditions.filter((item) => !isBlank(item));
    if (typeof first !== "string") return undefined;
    return rest.length > 0 ? `${first} (+${rest.length})` : first;
  },
  run: ({ config, input }) => ({
    port: evaluateCondition(config.condition) ? "true" : "false",
    data: input,
  }),
});
