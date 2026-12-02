// SPDX-License-Identifier: AGPL-3.0-only
import { z } from "zod";
import { getPath } from "./list-common";

/**
 * Shared condition evaluator for IF, Filter, and Switch nodes.
 * Supports typed conditions with operators, combinators (and/or), and options.
 * Similar to n8n's condition structure.
 */

export const ConditionType = {
  String: "string",
  Number: "number",
  Boolean: "boolean",
  DateTime: "dateTime",
  Array: "array",
  Object: "object",
} as const;

export type ConditionType = (typeof ConditionType)[keyof typeof ConditionType];

export const StringOperators = {
  Equals: "equals",
  NotEquals: "notEquals",
  Contains: "contains",
  NotContains: "notContains",
  StartsWith: "startsWith",
  EndsWith: "endsWith",
  Regex: "regex",
  NotRegex: "notRegex",
  Empty: "empty",
  NotEmpty: "notEmpty",
} as const;

export type StringOperator = (typeof StringOperators)[keyof typeof StringOperators];

export const NumberOperators = {
  Equals: "equals",
  NotEquals: "notEquals",
  GreaterThan: "gt",
  GreaterThanOrEqual: "gte",
  LessThan: "lt",
  LessThanOrEqual: "lte",
  Empty: "empty",
  NotEmpty: "notEmpty",
} as const;

export type NumberOperator = (typeof NumberOperators)[keyof typeof NumberOperators];

export const BooleanOperators = {
  True: "true",
  False: "false",
  Empty: "empty",
  NotEmpty: "notEmpty",
} as const;

export type BooleanOperator = (typeof BooleanOperators)[keyof typeof BooleanOperators];

export const DateTimeOperators = {
  Equals: "equals",
  Before: "before",
  After: "after",
  Empty: "empty",
  NotEmpty: "notEmpty",
} as const;

export type DateTimeOperator = (typeof DateTimeOperators)[keyof typeof DateTimeOperators];

export const ArrayOperators = {
  Contains: "contains",
  NotContains: "notContains",
  Empty: "empty",
  NotEmpty: "notEmpty",
  LengthEquals: "lengthEquals",
  LengthGreaterThan: "lengthGt",
  LengthLessThan: "lengthLt",
} as const;

export type ArrayOperator = (typeof ArrayOperators)[keyof typeof ArrayOperators];

export const ObjectOperators = {
  Empty: "empty",
  NotEmpty: "notEmpty",
  HasKey: "hasKey",
  NotHasKey: "notHasKey",
} as const;

export type ObjectOperator = (typeof ObjectOperators)[keyof typeof ObjectOperators];

export const ConditionSchema = z
  .object({
    type: z.nativeEnum(ConditionType),
    field: z.string(),
    operator: z.string(),
    value: z.unknown().optional(),
  })
  .meta({
    title: "Condition",
    description: "A typed condition with field, operator, and value",
  });

export type Condition = z.infer<typeof ConditionSchema>;

export type ConditionEntry = Condition | ConditionGroup;

export const ConditionGroupSchema: z.ZodType<{
  combinator: "and" | "or";
  conditions: ConditionEntry[];
}> = z
  .lazy(() =>
    z.object({
      combinator: z.enum(["and", "or"]).default("and"),
      conditions: z.array(z.union([ConditionSchema, ConditionGroupSchema])).min(1),
    }),
  )
  .meta({
    title: "Condition Group",
    description: "Multiple conditions joined by AND or OR, supports nesting",
  });

export type ConditionGroup = z.infer<typeof ConditionGroupSchema>;

export const ConditionOptionsSchema = z.object({
  ignoreCase: z.boolean().default(false).meta({
    title: "Ignore Case",
    description: "String comparisons are case-insensitive",
  }),
  looseTypeValidation: z.boolean().default(false).meta({
    title: "Loose Type Validation",
    description: "Coerce types when possible (e.g., string '5' to number 5)",
  }),
});

export type ConditionOptions = { ignoreCase?: boolean; looseTypeValidation?: boolean };

function resolveOptions(options?: ConditionOptions): {
  ignoreCase: boolean;
  looseTypeValidation: boolean;
} {
  return {
    ignoreCase: options?.ignoreCase ?? false,
    looseTypeValidation: options?.looseTypeValidation ?? false,
  };
}

/**
 * Evaluates a typed condition against an item.
 */
function evaluateTypedCondition(
  condition: Condition,
  item: unknown,
  options: { ignoreCase: boolean; looseTypeValidation: boolean },
): boolean {
  const fieldValue = condition.field === "" ? item : getPath(item, condition.field);
  const { type, operator, value } = condition;
  const { ignoreCase, looseTypeValidation } = options;

  // Helper to coerce value if loose validation is on
  const coerceValue = (val: unknown, targetType: ConditionType): unknown => {
    if (!looseTypeValidation || val === undefined || val === null) return val;
    if (targetType === "number" && typeof val === "string") {
      const num = Number(val);
      return Number.isNaN(num) ? val : num;
    }
    if (targetType === "boolean" && typeof val === "string") {
      if (val.toLowerCase() === "true") return true;
      if (val.toLowerCase() === "false") return false;
    }
    return val;
  };

  const actualValue = coerceValue(fieldValue, type);
  const compareValue = coerceValue(value, type);

  switch (type) {
    case "string": {
      const str = actualValue === null || actualValue === undefined ? "" : String(actualValue);
      const cmp = compareValue === null || compareValue === undefined ? "" : String(compareValue);
      const a = ignoreCase ? str.toLowerCase() : str;
      const b = ignoreCase ? cmp.toLowerCase() : cmp;

      switch (operator) {
        case "equals":
          return a === b;
        case "notEquals":
          return a !== b;
        case "contains":
          return a.includes(b);
        case "notContains":
          return !a.includes(b);
        case "startsWith":
          return a.startsWith(b);
        case "endsWith":
          return a.endsWith(b);
        case "regex": {
          try {
            const flags = ignoreCase ? "i" : "";
            return new RegExp(cmp, flags).test(str);
          } catch {
            return false;
          }
        }
        case "notRegex": {
          try {
            const flags = ignoreCase ? "i" : "";
            return !new RegExp(cmp, flags).test(str);
          } catch {
            return false;
          }
        }
        case "empty":
          return str.trim() === "";
        case "notEmpty":
          return str.trim() !== "";
        default:
          return false;
      }
    }

    case "number": {
      const num = typeof actualValue === "number" ? actualValue : Number(actualValue);
      const cmp = typeof compareValue === "number" ? compareValue : Number(compareValue);

      switch (operator) {
        case "equals":
          return num === cmp;
        case "notEquals":
          return num !== cmp;
        case "gt":
          return num > cmp;
        case "gte":
          return num >= cmp;
        case "lt":
          return num < cmp;
        case "lte":
          return num <= cmp;
        case "empty":
          return Number.isNaN(num) || actualValue === null || actualValue === undefined;
        case "notEmpty":
          return !Number.isNaN(num) && actualValue !== null && actualValue !== undefined;
        default:
          return false;
      }
    }

    case "boolean": {
      const bool =
        typeof actualValue === "boolean"
          ? actualValue
          : actualValue === "true" || actualValue === 1;

      switch (operator) {
        case "true":
          return bool === true;
        case "false":
          return bool === false;
        case "empty":
          return actualValue === null || actualValue === undefined || actualValue === "";
        case "notEmpty":
          return actualValue !== null && actualValue !== undefined && actualValue !== "";
        default:
          return false;
      }
    }

    case "dateTime": {
      const date = actualValue instanceof Date ? actualValue : new Date(actualValue as string);
      const cmpDate =
        compareValue instanceof Date ? compareValue : new Date(compareValue as string);
      const isValid = !Number.isNaN(date.getTime());
      const isCmpValid = !Number.isNaN(cmpDate.getTime());

      switch (operator) {
        case "equals":
          return isValid && isCmpValid && date.getTime() === cmpDate.getTime();
        case "before":
          return isValid && isCmpValid && date.getTime() < cmpDate.getTime();
        case "after":
          return isValid && isCmpValid && date.getTime() > cmpDate.getTime();
        case "empty":
          return !isValid || actualValue === null || actualValue === undefined;
        case "notEmpty":
          return isValid && actualValue !== null && actualValue !== undefined;
        default:
          return false;
      }
    }

    case "array": {
      const arr = Array.isArray(actualValue) ? actualValue : [];

      switch (operator) {
        case "contains": {
          if (looseTypeValidation && typeof compareValue === "string") {
            return arr.some((item) => String(item) === compareValue);
          }
          return arr.includes(compareValue);
        }
        case "notContains": {
          if (looseTypeValidation && typeof compareValue === "string") {
            return !arr.some((item) => String(item) === compareValue);
          }
          return !arr.includes(compareValue);
        }
        case "empty":
          return arr.length === 0;
        case "notEmpty":
          return arr.length > 0;
        case "lengthEquals":
          return arr.length === Number(compareValue);
        case "lengthGt":
          return arr.length > Number(compareValue);
        case "lengthLt":
          return arr.length < Number(compareValue);
        default:
          return false;
      }
    }

    case "object": {
      const obj =
        typeof actualValue === "object" && actualValue !== null && !Array.isArray(actualValue)
          ? (actualValue as Record<string, unknown>)
          : {};

      switch (operator) {
        case "empty":
          return Object.keys(obj).length === 0;
        case "notEmpty":
          return Object.keys(obj).length > 0;
        case "hasKey":
          return typeof compareValue === "string" && compareValue in obj;
        case "notHasKey":
          return typeof compareValue === "string" && !(compareValue in obj);
        default:
          return false;
      }
    }

    default:
      return false;
  }
}

function isConditionGroup(entry: unknown): entry is ConditionGroup {
  return (
    entry !== null &&
    typeof entry === "object" &&
    !Array.isArray(entry) &&
    "combinator" in entry &&
    "conditions" in entry
  );
}

function isCondition(entry: unknown): entry is Condition {
  return (
    entry !== null &&
    typeof entry === "object" &&
    !Array.isArray(entry) &&
    "type" in entry &&
    "field" in entry &&
    "operator" in entry
  );
}

/**
 * Evaluates a condition group (typed conditions with combinator, supports nested groups).
 * Note: `ignoreCase` and `looseTypeValidation` come from the node-level options. The same keys
 * on a condition item are parsed with a `false` default, so an item value cannot tell "set by
 * the user" from "absent". Treat the node-level options as the source of truth.
 */
export function evaluateConditionGroup(
  group: ConditionGroup,
  item: unknown,
  options?: ConditionOptions,
): boolean {
  if (group.conditions.length === 0) return false;

  const resolved = resolveOptions(options);
  const results = group.conditions.map((entry) => {
    if (isConditionGroup(entry)) {
      return evaluateConditionGroup(entry as ConditionGroup, item, options);
    }
    if (isCondition(entry)) {
      return evaluateTypedCondition(entry as Condition, item, resolved);
    }
    return false;
  });

  return group.combinator === "or" ? results.some(Boolean) : results.every(Boolean);
}

/**
 * A short one-line label for a condition or group, for node subtitles. Handles nested groups,
 * which have no field or operator of their own.
 */
export function describeConditionEntry(entry: unknown): string {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return "";
  const e = entry as Record<string, unknown>;
  if (typeof e.combinator === "string" && Array.isArray(e.conditions)) {
    const inner = e.conditions.length > 0 ? describeConditionEntry(e.conditions[0]) : "";
    const rest = e.conditions.length > 1 ? ` +${e.conditions.length - 1}` : "";
    return `(${inner}${rest})`;
  }
  const field = typeof e.field === "string" ? e.field : "";
  const operator = typeof e.operator === "string" ? e.operator : "";
  const value = e.value !== undefined ? ` ${String(e.value)}` : "";
  return field ? `${field} ${operator}${value}` : `${operator}${value}`;
}

/**
 * Main entry point: evaluates conditions (typed or legacy) against an item.
 * Returns true if the condition passes.
 */
export function evaluateConditions(
  conditions: unknown,
  item: unknown,
  options?: ConditionOptions,
): boolean {
  // Check if it's a typed condition group
  if (
    conditions !== null &&
    typeof conditions === "object" &&
    !Array.isArray(conditions) &&
    "combinator" in conditions &&
    "conditions" in conditions
  ) {
    const group = conditions as ConditionGroup;
    // Check if conditions array contains typed conditions or nested groups
    if (Array.isArray(group.conditions) && group.conditions.length > 0) {
      const first = group.conditions[0];
      if (
        first &&
        typeof first === "object" &&
        (("type" in first && "field" in first && "operator" in first) ||
          ("combinator" in first && "conditions" in first))
      ) {
        return evaluateConditionGroup(group, item, options);
      }
    }
  }

  // Legacy: treat as boolean expression (already resolved)
  return Boolean(conditions);
}
