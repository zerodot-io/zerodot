// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Safe expression evaluator for the text inside `{{ }}`. It reads a subset of JavaScript and runs
 * it with its own interpreter: no eval, no new Function, no host Function, no prototype access.
 * Only the functions and methods that the engine lists can run. Values of the scope are read only.
 * The code is in `./expression/`.
 */

import { DateTime } from "luxon";
import { CustomData, NodeEntry } from "./expression/ambient";
import { collectNames } from "./expression/collect";
import { ExpressionError } from "./expression/errors";
import { stringify } from "./expression/extensions/util";
import { GLOBALS } from "./expression/globals";
import { type ExpressionOptions, Interpreter } from "./expression/interpreter";
import { type Node, parseSource } from "./expression/parser";
import { findClosingBrace } from "./expression/tokenizer";

export { CustomData, NodeEntry } from "./expression/ambient";
export { BUDGET, ExpressionBudget } from "./expression/budget";
export { ExpressionError } from "./expression/errors";
export {
  FROM_AI_TYPES,
  type FromAICall,
  type FromAIType,
  fromAICalls,
  ToolInput,
} from "./expression/from-ai";
export { StrictRecord } from "./expression/host";

const CREDENTIAL_REF =
  /\$credentials\[\s*(?:"([^"]+)"|'([^']+)')\s*\](?:\.([A-Za-z_][\w-]*)|\[\s*(?:"([^"]+)"|'([^']+)')\s*\])/g;

/**
 * Credential fields that a text reads as `$credentials["name"].field`. Only this static form is
 * valid, so a workflow shows which credentials it reads. `invalid` is true when the text has a
 * `$credentials` that is not in this form, for example a name that comes from an expression.
 */
export function credentialRefsUsed(text: string): {
  refs: { name: string; field: string }[];
  invalid: boolean;
} {
  const refs: { name: string; field: string }[] = [];
  for (const match of text.matchAll(CREDENTIAL_REF)) {
    const name = match[1] ?? match[2];
    const field = match[3] ?? match[4] ?? match[5];
    if (name && field) refs.push({ name, field });
  }
  const total = text.split("$credentials").length - 1;
  return { refs, invalid: total !== refs.length };
}

const CACHE_SIZE = 500;
const cache = new Map<string, Node>();

/** The tree of a source text. The newest 500 trees stay in memory. */
function parse(source: string): Node {
  const cached = cache.get(source);
  if (cached) {
    cache.delete(source);
    cache.set(source, cached);
    return cached;
  }
  let node: Node;
  try {
    node = parseSource(source);
  } catch (error) {
    if (error instanceof RangeError) throw new ExpressionError("The expression is nested too deep");
    throw error;
  }
  cache.set(source, node);
  if (cache.size > CACHE_SIZE) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  return node;
}

/**
 * The expressions of a text that are not valid, or that read a name the run does not give.
 * `isKnown` says if a node can read a name. Names that the expression declares itself, and the
 * global names (`Math`, `JSON`, `DateTime`, ...), are known. Returns one message for each problem.
 */
export function templateProblems(input: string, isKnown: (name: string) => boolean): string[] {
  if (!input.includes("{{")) return [];
  let segments: Segment[];
  try {
    segments = splitTemplate(withoutLeadingEquals(input));
  } catch (error) {
    return [error instanceof ExpressionError ? error.detail : String(error)];
  }
  const problems: string[] = [];
  for (const segment of segments) {
    if (!("expression" in segment)) continue;
    try {
      const names = new Set<string>();
      collectNames(parse(segment.expression), names);
      for (const name of names) {
        if (Object.hasOwn(GLOBALS, name)) continue;
        if (!isKnown(name)) {
          problems.push(`"{{ ${segment.expression} }}" reads "${name}", which does not exist`);
        }
      }
    } catch (error) {
      if (!(error instanceof ExpressionError)) throw error;
      problems.push(`"{{ ${segment.expression} }}": ${error.detail}`);
    }
  }
  return problems;
}

/** Throws an `ExpressionError` when the source is not valid. Nothing is evaluated. */
export function parseExpression(source: string): void {
  parse(source);
}

export { configureExpressions, type ExpressionOptions } from "./expression/interpreter";

export function evaluateExpression(
  source: string,
  scope: Record<string, unknown>,
  options?: ExpressionOptions,
): unknown {
  return new Interpreter(scope, options).run(parse(source));
}

type Segment = { text: string } | { expression: string };

function splitTemplate(input: string): Segment[] {
  const segments: Segment[] = [];
  let rest = input;
  while (rest.length > 0) {
    const start = rest.indexOf("{{");
    if (start === -1) {
      segments.push({ text: rest });
      break;
    }
    // The end is the first "}}" that is not in a text or in an object of the expression.
    const close = findClosingBrace(rest, start + 2);
    let end = close !== -1 && rest[close + 1] === "}" ? close : -1;
    if (end === -1) end = rest.indexOf("}}", start + 2);
    if (end === -1) throw new ExpressionError('Missing "}}"');
    if (start > 0) segments.push({ text: rest.slice(0, start) });
    segments.push({ expression: rest.slice(start + 2, end).trim() });
    rest = rest.slice(end + 2);
  }
  return segments;
}

/**
 * Some tools start an expression value with "=", for example "={{ $json.a }}". A text that starts
 * with "=" and has `{{` drops the "=", so both forms work.
 */
export function withoutLeadingEquals(input: string): string {
  return input.startsWith("=") && input.includes("{{") ? input.slice(1) : input;
}

/** A string with one `{{ }}` and nothing else keeps the value type. Otherwise the result is text. */
export function resolveTemplate(
  input: string,
  scope: Record<string, unknown>,
  options?: ExpressionOptions,
): unknown {
  if (!input.includes("{{")) return input;
  const segments = splitTemplate(withoutLeadingEquals(input));
  const only = segments.length === 1 ? segments[0] : undefined;
  if (only && "expression" in only) return evaluateExpression(only.expression, scope, options);
  return segments
    .map((s) =>
      "text" in s ? s.text : stringify(evaluateExpression(s.expression, scope, options)),
    )
    .join("");
}

/** Resolve every string inside a config value. Errors carry the path to the bad value. */
export function resolveConfig(
  value: unknown,
  scope: Record<string, unknown>,
  path = "config",
  options?: ExpressionOptions,
): unknown {
  if (typeof value === "string") {
    try {
      return resolveTemplate(value, scope, options);
    } catch (error) {
      if (error instanceof ExpressionError) {
        const inner = error.path ? ` [${error.path}]` : "";
        throw new ExpressionError(`${error.detail}${inner}`, path);
      }
      throw error;
    }
  }
  if (Array.isArray(value)) {
    return value.map((item, index) => resolveConfig(item, scope, `${path}[${index}]`, options));
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        resolveConfig(item, scope, `${path}.${key}`, options),
      ]),
    );
  }
  return value;
}

/**
 * The scope for a live preview of an expression, as the editor shows it. It has the same names as
 * a run: `$execution`, `$workflow`, `$parameter`, `$prevNode`, `$itemIndex` and `$runIndex`.
 * `$now` and `$today` come from the engine.
 */
export function previewScope(options: {
  input: unknown;
  variables?: Record<string, unknown>;
  /** The last output of each node, by node name. */
  outputs?: Record<string, unknown>;
  workflow?: { id: string; name: string; active: boolean };
  parameter?: unknown;
  prevNode?: { name: string; outputIndex: number; runIndex: number };
  extra?: Record<string, unknown>;
}): Record<string, unknown> {
  return {
    $input: options.input,
    $vars: options.variables ?? {},
    $node: Object.fromEntries(
      Object.entries(options.outputs ?? {}).map(([name, data]) => [name, new NodeEntry(data, {})]),
    ),
    $run: { id: "run_preview", startedAt: DateTime.now().toISO() ?? "" },
    $resumeUrl: {},
    $execution: {
      id: "run_preview",
      mode: "test",
      resumeUrl: "",
      resumeFormUrl: "",
      customData: new CustomData(new Map()),
    },
    $workflow: options.workflow ?? { id: "workflow_preview", name: "", active: false },
    $parameter: options.parameter ?? {},
    $prevNode: options.prevNode ?? { name: "", outputIndex: 0, runIndex: 0 },
    $itemIndex: 0,
    $runIndex: 0,
    ...options.extra,
  };
}
