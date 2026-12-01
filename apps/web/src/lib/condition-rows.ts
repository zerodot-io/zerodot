// SPDX-License-Identifier: AGPL-3.0-only
// The value of the If node as rows for the visual editor, and back. One row is a comparison
// (read and written with `readComparison` and `serialize`) or an expression as text.
import { readComparison, serialize } from "./condition";

export type Combinator = "and" | "or";

/** `left op right`. `source` is the saved text. It stays until the row is edited. */
export type CompareRow = {
  id: string;
  kind: "compare";
  left: string;
  op: string;
  right: string;
  source?: string;
};
/** An expression that is not one comparison. It is edited as text. */
export type RawRow = { id: string; kind: "raw"; text: string };
export type Row = CompareRow | RawRow;

export type GroupValue = { combinator: Combinator; conditions: unknown[] };
export type ConditionValue = string | GroupValue | undefined;

let counter = 0;
const newId = () => `condition-${++counter}`;

export function blankRow(): CompareRow {
  return { id: newId(), kind: "compare", left: "", op: "==", right: "" };
}

/** True when the text joins conditions or branches outside of quotes. */
function hasLogic(text: string): boolean {
  const bare = text.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, "");
  return /&&|\|\||\?/.test(bare);
}

export function readRow(value: unknown): Row {
  if (typeof value !== "string" || value.trim() === "") return blankRow();
  const comparison = hasLogic(value) ? null : readComparison(value);
  if (!comparison) return { id: newId(), kind: "raw", text: value };
  // The saved text stays when the editor writes the same text. A value from an older version
  // (for example `{{ {{ $a }} == 1 }}`) has no source, so it is written again.
  const row: CompareRow = { id: newId(), kind: "compare", ...comparison };
  return serialize(comparison) === value ? { ...row, source: value } : row;
}

/** The expression of a row. Empty text means the row is not finished. */
export function rowText(row: Row): string {
  if (row.kind === "raw") return row.text.trim() === "" ? "" : row.text;
  if (row.source !== undefined) return row.source;
  return serialize(row) ?? "";
}

function readGroup(value: unknown): GroupValue | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const group = value as Record<string, unknown>;
  if (group.combinator !== "and" && group.combinator !== "or") return null;
  if (!Array.isArray(group.conditions)) return null;
  return { combinator: group.combinator, conditions: group.conditions };
}

/** True when the visual editor can show the value: nothing, an expression, or a group of text. */
export function isCondition(value: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value === "string") {
    const text = value.trim();
    return text === "" || (text.startsWith("{{") && text.endsWith("}}"));
  }
  const group = readGroup(value);
  return group?.conditions.every((item) => typeof item === "string") === true;
}

export function readCondition(value: unknown): { rows: Row[]; combinator: Combinator } {
  const group = readGroup(value);
  if (!group) return { rows: [readRow(value)], combinator: "and" };
  const rows = group.conditions.map(readRow);
  return { rows: rows.length > 0 ? rows : [blankRow()], combinator: group.combinator };
}

/** One row is an expression. Many rows are a group. Rows that are not finished are left out. */
export function writeCondition(rows: Row[], combinator: Combinator): ConditionValue {
  const texts = rows.map(rowText).filter((text) => text !== "");
  if (texts.length === 0) return undefined;
  if (texts.length === 1) return texts[0];
  return { combinator, conditions: texts };
}

/** The value saved again from what the editor shows. It differs when the value is old. */
export function normalizeCondition(value: unknown): { changed: boolean; next: ConditionValue } {
  const { rows, combinator } = readCondition(value);
  const next = writeCondition(rows, combinator);
  return { changed: JSON.stringify(next ?? null) !== JSON.stringify(value ?? null), next };
}
