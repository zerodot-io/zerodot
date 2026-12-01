// SPDX-License-Identifier: AGPL-3.0-only

/** Helpers for the If condition editor: `{{ left op right }}` to and from three fields. */

export type Comparison = { left: string; op: string; right: string };

type Segment = { text: string } | { expression: string };

const COMPARISON = /^\{\{\s*(.+?)\s*(==|!=|>=|<=|>|<)\s*(.+?)\s*\}\}$/;

/** Same cuts as the engine template splitter. A `{{` with no `}}` stays text. */
function split(input: string): Segment[] {
  const segments: Segment[] = [];
  let rest = input;
  while (rest.length > 0) {
    const start = rest.indexOf("{{");
    const end = start === -1 ? -1 : rest.indexOf("}}", start + 2);
    if (end === -1) {
      segments.push({ text: rest });
      break;
    }
    if (start > 0) segments.push({ text: rest.slice(0, start) });
    segments.push({ expression: rest.slice(start + 2, end).trim() });
    rest = rest.slice(end + 2);
  }
  return segments;
}

/** One expression gives the bare expression. Mixed text gives a `+` concatenation. */
function join(segments: Segment[]): string {
  const [first] = segments;
  if (segments.length === 1 && first && "expression" in first) return first.expression;
  return segments
    .map((s) => ("text" in s ? JSON.stringify(s.text) : `(${s.expression})`))
    .join(" + ");
}

const hasExpression = (segments: Segment[]) => segments.some((s) => "expression" in s);

/** `{{ x }}` becomes `x`. Plain text stays as it is. */
function unwrap(text: string): string {
  const trimmed = text.trim();
  const segments = split(trimmed);
  return hasExpression(segments) ? join(segments) : trimmed;
}

function isJsonString(text: string): boolean {
  try {
    return typeof JSON.parse(text) === "string";
  } catch {
    return false;
  }
}

/** `$input.a`, `$node["A b"].x`, `$vars.k[0]` */
const PATH = /^\$[\w$]*(?:\.[\w$]+|\[[^\]]+\])*$/;
const NUMBER_OR_KEYWORD = /^(-?\d+(\.\d+)?|true|false|null)$/;

/** A path or any expression shows as `{{ x }}`, the same as a dragged field. */
function wrap(text: string): string {
  if (text === "" || NUMBER_OR_KEYWORD.test(text) || isJsonString(text)) return text;
  if (hasExpression(split(text))) return text;
  return `{{ ${text} }}`;
}

/** A number, a keyword, a path or a quoted string stays bare. Other text gets quotes. */
function quote(right: string): string {
  const text = right.trim();
  if (text === "" || NUMBER_OR_KEYWORD.test(text) || PATH.test(text)) return text;
  return isJsonString(text) ? text : JSON.stringify(text);
}

function rightSide(text: string): string {
  const trimmed = text.trim();
  return hasExpression(split(trimmed)) ? unwrap(trimmed) : quote(trimmed);
}

export function readComparison(value: unknown): Comparison | null {
  if (typeof value !== "string") return null;
  const match = COMPARISON.exec(value);
  if (!match) return null;
  const [, left = "", op = "==", right = ""] = match;
  let shown = wrap(right);
  try {
    const parsed: unknown = JSON.parse(right);
    // A quoted string shows without quotes, unless it would read as a path or a number.
    if (typeof parsed === "string") {
      shown = quote(parsed) === JSON.stringify(parsed) ? parsed : right;
    }
  } catch {
    // Not JSON: a path or an expression. It shows as `{{ x }}`.
  }
  return { left: wrap(left), op, right: shown };
}

export function serialize(c: Comparison): string | undefined {
  if (c.left.trim() === "") return undefined;
  return `{{ ${unwrap(c.left)} ${c.op} ${rightSide(c.right) || '""'} }}`;
}
