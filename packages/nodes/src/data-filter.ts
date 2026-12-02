// SPDX-License-Identifier: AGPL-3.0-only
import { defineNode, resolveTemplate } from "@zerodot/engine";
import { z } from "zod";
import {
  type ConditionOptions,
  ConditionOptionsSchema,
  ConditionSchema,
  describeConditionEntry,
  evaluateConditions,
} from "./condition-evaluator";
import { DEFAULT_LIST, listField, toList } from "./list-common";

const conditionItemSchema = z.object({
  id: z.string().optional().meta({ ui: "hidden" }),
  ...ConditionOptionsSchema.shape,
  ...ConditionSchema.shape,
});

const groupItemSchema: z.ZodType<unknown> = z.lazy(() =>
  z.object({
    id: z.string().optional().meta({ ui: "hidden" }),
    combinator: z.enum(["and", "or"]).default("and"),
    conditions: z.array(z.union([conditionItemSchema, groupItemSchema])).min(1),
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
  mode: z.literal("expression").default("expression"),
  list: listField,
  // Runs once for each item. Read the item with $item or $json, and its position with $index or $itemIndex.
  condition: z.string().min(1).meta({ ui: "expression" }),
});

const configSchema = z.discriminatedUnion("mode", [
  typedConditionConfig.extend({ mode: z.literal("typed"), list: listField }),
  legacyConfig,
]);

export default defineNode({
  type: "data.filter",
  label: "Filter",
  description: "Keep only items matching a condition",
  category: "data",
  icon: "FilterIcon",
  actions: [
    { label: "Expression (legacy)", config: { mode: "expression" } },
    { label: "Condition Builder", config: { mode: "typed" } },
  ],
  config: configSchema,
  defaultConfig: { mode: "expression", list: DEFAULT_LIST, condition: "{{ $item.status == 200 }}" },
  rawConfigKeys: ["condition"],
  ports: { in: ["in"], out: ["out", "discarded"] },
  subtitle: (config) => {
    if (config.mode === "typed") {
      const conditions = Array.isArray(config.conditions) ? config.conditions : [];
      if (conditions.length === 0) return undefined;
      const label = describeConditionEntry(conditions[0]);
      return conditions.length > 1 ? `${label} (+${conditions.length - 1})` : label;
    }
    return typeof config.condition === "string" ? config.condition : undefined;
  },
  run: ({ config, scope }) => {
    const list = toList(config.list);
    if (config.mode === "typed") {
      const opts: ConditionOptions = {
        ignoreCase: config.ignoreCase,
        looseTypeValidation: config.looseTypeValidation,
      };
      const kept: unknown[] = [];
      const discarded: unknown[] = [];
      for (const item of list) {
        if (
          evaluateConditions(
            { combinator: config.combinator, conditions: config.conditions },
            item,
            opts,
          )
        ) {
          kept.push(item);
        } else {
          discarded.push(item);
        }
      }
      return { port: "out", data: kept, additionalOutputs: { discarded } };
    }
    // Legacy expression mode
    const kept: unknown[] = [];
    const discarded: unknown[] = [];
    for (const [index, item] of list.entries()) {
      if (resolveTemplate(config.condition, { ...scope, $item: item, $index: index })) {
        kept.push(item);
      } else {
        discarded.push(item);
      }
    }
    return { port: "out", data: kept, additionalOutputs: { discarded } };
  },
});
