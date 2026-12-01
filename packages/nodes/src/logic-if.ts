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

/**
 * True or false for a condition after expressions are resolved. An empty group is false, the
 * same as a missing condition.
 */
export function evaluateCondition(condition: unknown): boolean {
  if (!isConditionGroup(condition)) return Boolean(condition);
  if (condition.conditions.length === 0) return false;
  return condition.combinator === "or"
    ? condition.conditions.some(Boolean)
    : condition.conditions.every(Boolean);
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
    const [first, ...rest] = condition.conditions;
    if (typeof first !== "string") return undefined;
    return rest.length > 0 ? `${first} ${condition.combinator} ${rest.length} more` : first;
  },
  run: ({ config, input }) => ({
    port: evaluateCondition(config.condition) ? "true" : "false",
    data: input,
  }),
});
