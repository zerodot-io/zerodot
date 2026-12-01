// SPDX-License-Identifier: AGPL-3.0-only

import { Delete02Icon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@zerodot/ui";
import { useEffect, useRef, useState } from "react";
import { m, msg } from "../lib/i18n";
import { ExpressionInput } from "./expression-input";

/** Text in a field is a JSON value, or a string such as {{ expression }}. */
export function parseAny(raw: string): unknown {
  const text = raw.trim();
  if (text === "") return undefined;
  if (text.startsWith("{{")) return raw;
  try {
    return JSON.parse(text);
  } catch {
    return raw;
  }
}

export function formatAny(value: unknown): string {
  if (value === undefined) return "";
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

let counter = 0;
const nextId = () => `row-${++counter}`;

/** Rows that the user edits. A row can be half done, so the rows live here and the value follows. */
function useRows<Row extends { id: string }>(
  value: unknown,
  read: (value: unknown) => Row[],
  write: (rows: Row[]) => unknown,
  onChange: (next: unknown) => void,
) {
  const [rows, setRows] = useState<Row[]>(() => read(value));
  const latest = useRef(rows);
  latest.current = rows;
  // The value changed from outside (undo, a pasted node): read it again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: read and write do not change
  useEffect(() => {
    if (!same(write(latest.current), value)) setRows(read(value));
  }, [value]);
  const update = (next: Row[]) => {
    setRows(next);
    onChange(write(next));
  };
  return { rows, update };
}

function AddZone({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center justify-center gap-2 rounded-lg border border-dashed bg-muted/40 px-3 py-4 text-muted-foreground transition-colors duration-150 hover:text-foreground"
    >
      <HugeiconsIcon icon={PlusSignIcon} className="size-4" />
      <span className="font-medium text-primary">{label}</span>
    </button>
  );
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="mt-2 text-muted-foreground transition-colors duration-150 hover:text-foreground"
    >
      <HugeiconsIcon icon={Delete02Icon} className="size-4" />
    </button>
  );
}

const plain = "rounded-none border-0 shadow-none focus-visible:ring-0";
const plainSelect = `${plain} w-full`;

// ---- Fields: name, type, value ----

type FieldType = "string" | "number" | "boolean" | "json";
type FieldRow = { id: string; name: string; type: FieldType; text: string };

const TYPE_LABELS: Record<FieldType, string> = {
  string: "type_string",
  number: "type_number",
  boolean: "type_boolean",
  json: "field_object_or_array",
};

function readFields(value: unknown): FieldRow[] {
  if (!isRecord(value)) return [];
  return Object.entries(value).map(([name, item]) => {
    if (typeof item === "number") return { id: nextId(), name, type: "number", text: String(item) };
    if (typeof item === "boolean")
      return { id: nextId(), name, type: "boolean", text: String(item) };
    if (typeof item === "string") return { id: nextId(), name, type: "string", text: item };
    return { id: nextId(), name, type: "json", text: formatAny(item) };
  });
}

function decode({ type, text }: FieldRow): unknown {
  if (type === "number")
    return text.trim() !== "" && !Number.isNaN(Number(text)) ? Number(text) : text;
  if (type === "boolean") return text === "true" ? true : text === "false" ? false : text;
  if (type === "json") return parseAny(text) ?? "";
  return text;
}

function writeFields(rows: FieldRow[]): Record<string, unknown> {
  return Object.fromEntries(
    rows.filter((r) => r.name.trim() !== "").map((r) => [r.name, decode(r)]),
  );
}

/**
 * Name, type and value for each field.
 * `typed` off gives plain text values, for example for headers.
 */
export function FieldsEditor({
  value,
  onChange,
  typed = true,
  addLabel,
}: {
  value: unknown;
  onChange: (next: Record<string, unknown>) => void;
  typed?: boolean;
  addLabel?: string;
}) {
  const { rows, update } = useRows<FieldRow>(value, readFields, writeFields, (next) =>
    onChange(next as Record<string, unknown>),
  );
  const patch = (id: string, change: Partial<FieldRow>) =>
    update(rows.map((r) => (r.id === id ? { ...r, ...change } : r)));
  return (
    <div className="flex flex-col gap-3">
      {rows.map((row) => (
        <div key={row.id} className="flex gap-2">
          <RemoveButton
            label={`Remove ${row.name || "field"}`}
            onClick={() => update(rows.filter((r) => r.id !== row.id))}
          />
          <div className="flex min-w-0 flex-1 flex-col divide-y overflow-hidden rounded-md border bg-card">
            <Input
              aria-label={m.field_key()}
              placeholder="key"
              value={row.name}
              className={plain}
              onChange={(event) => patch(row.id, { name: event.target.value })}
            />
            {typed && (
              <Select
                value={row.type}
                items={Object.entries(TYPE_LABELS).map(([v, label]) => ({
                  value: v,
                  label: msg(label),
                }))}
                onValueChange={(next) =>
                  patch(row.id, {
                    type: next as FieldType,
                    text:
                      next === "boolean" && !/^(true|false)$/.test(row.text) ? "true" : row.text,
                  })
                }
              >
                <SelectTrigger aria-label={m.field_type()} className={plainSelect}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(TYPE_LABELS).map(([v, label]) => (
                    <SelectItem key={v} value={v}>
                      {msg(label)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {typed && row.type === "boolean" && /^(true|false)$/.test(row.text) ? (
              <Select
                value={row.text}
                items={[
                  { value: "true", label: "true" },
                  { value: "false", label: "false" },
                ]}
                onValueChange={(next) => next && patch(row.id, { text: next })}
              >
                <SelectTrigger aria-label={m.field_value()} className={plainSelect}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="true">true</SelectItem>
                  <SelectItem value="false">false</SelectItem>
                </SelectContent>
              </Select>
            ) : (
              <ExpressionInput
                multiline={typed && row.type === "json"}
                value={row.text}
                placeholder="value"
                className={plain}
                onChange={(text) => patch(row.id, { text })}
              />
            )}
          </div>
        </div>
      ))}
      <AddZone
        label={addLabel ?? m.field_add_field()}
        onClick={() => update([...rows, { id: nextId(), name: "", type: "string", text: "" }])}
      />
    </div>
  );
}

// ---- Filter: field, operator, value ----

const OPS = [
  { value: "eq", labelKey: "op_is_equal_to" },
  { value: "neq", labelKey: "op_is_not_equal_to" },
  { value: "gt", labelKey: "op_is_greater_than" },
  { value: "gte", labelKey: "op_is_greater_or_equal" },
  { value: "lt", labelKey: "op_is_less_than" },
  { value: "lte", labelKey: "op_is_less_or_equal" },
  { value: "contains", labelKey: "op_contains" },
  { value: "in", labelKey: "op_is_one_of" },
  { value: "isNull", labelKey: "op_is_empty" },
];

type FilterRow = { id: string; field: string; op: string; text: string };

function toCondition(row: FilterRow): Record<string, unknown> {
  if (row.op === "isNull") return { field: row.field, op: row.op };
  if (row.op === "in") {
    return {
      field: row.field,
      op: row.op,
      value: row.text.split(",").map((part) => parseAny(part.trim()) ?? ""),
    };
  }
  return { field: row.field, op: row.op, value: parseAny(row.text) ?? "" };
}

function fromCondition(item: Record<string, unknown>): FilterRow | null {
  if (typeof item.field !== "string" || typeof item.op !== "string") return null;
  const text = Array.isArray(item.value)
    ? item.value.map((v) => formatAny(v)).join(", ")
    : formatAny(item.value);
  return { id: nextId(), field: item.field, op: item.op, text };
}

/** A flat filter fits the editor. A nested one does not. */
export function isFlatFilter(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  if (!isRecord(value)) return false;
  const list = Array.isArray(value.and) ? value.and : Array.isArray(value.or) ? value.or : null;
  if (!list) return fromCondition(value) !== null;
  return list.every((item) => isRecord(item) && fromCondition(item) !== null);
}

function readFilter(value: unknown): FilterRow[] {
  if (!isRecord(value)) return [];
  const list = Array.isArray(value.and) ? value.and : Array.isArray(value.or) ? value.or : [value];
  return list.flatMap((item) => (isRecord(item) ? (fromCondition(item) ?? []) : []));
}

export function FilterEditor({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (next: unknown) => void;
}) {
  const [mode, setMode] = useState<"and" | "or">(
    isRecord(value) && Array.isArray(value.or) ? "or" : "and",
  );
  const write = (rows: FilterRow[], m: "and" | "or" = mode) => {
    const conditions = rows.filter((r) => r.field.trim() !== "").map(toCondition);
    if (conditions.length === 0) return undefined;
    return conditions.length === 1 ? conditions[0] : { [m]: conditions };
  };
  const { rows, update } = useRows<FilterRow>(value, readFilter, (r) => write(r), onChange);
  const patch = (id: string, change: Partial<FilterRow>) =>
    update(rows.map((r) => (r.id === id ? { ...r, ...change } : r)));
  return (
    <div className="flex flex-col gap-3">
      {rows.map((row, index) => (
        <div key={row.id} className="flex gap-2">
          <RemoveButton
            label={m.field_remove_condition()}
            onClick={() => update(rows.filter((r) => r.id !== row.id))}
          />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            {index > 0 && (
              <Select
                value={mode}
                items={[
                  { value: "and", label: m.field_and() },
                  { value: "or", label: m.field_or() },
                ]}
                onValueChange={(next) => {
                  const m = next === "or" ? "or" : "and";
                  setMode(m);
                  onChange(write(rows, m));
                }}
              >
                <SelectTrigger aria-label={m.field_combine_with()} className="w-24">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="and">{m.field_and()}</SelectItem>
                  <SelectItem value="or">{m.field_or()}</SelectItem>
                </SelectContent>
              </Select>
            )}
            <div className="flex flex-col divide-y overflow-hidden rounded-md border bg-card">
              <Input
                aria-label={m.field_column()}
                placeholder="column"
                value={row.field}
                className={plain}
                onChange={(event) => patch(row.id, { field: event.target.value })}
              />
              <Select
                value={row.op}
                items={OPS.map((o) => ({ value: o.value, label: msg(o.labelKey) }))}
                onValueChange={(op) => op && patch(row.id, { op })}
              >
                <SelectTrigger aria-label={m.field_operator()} className={plainSelect}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {OPS.map((op) => (
                    <SelectItem key={op.value} value={op.value}>
                      {msg(op.labelKey)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {row.op !== "isNull" && (
                <ExpressionInput
                  value={row.text}
                  placeholder="value"
                  className={plain}
                  onChange={(text) => patch(row.id, { text })}
                />
              )}
            </div>
          </div>
        </div>
      ))}
      <AddZone
        label={m.field_add_condition()}
        onClick={() => update([...rows, { id: nextId(), field: "", op: "eq", text: "" }])}
      />
    </div>
  );
}

// ---- Sort ----

type SortRow = { id: string; field: string; direction: string };

export function isSortList(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  return (
    Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.field === "string")
  );
}

export function SortEditor({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (next: unknown) => void;
}) {
  const { rows, update } = useRows<SortRow>(
    value,
    (v) =>
      Array.isArray(v)
        ? v.filter(isRecord).map((item) => ({
            id: nextId(),
            field: String(item.field ?? ""),
            direction: item.direction === "desc" ? "desc" : "asc",
          }))
        : [],
    (r) => {
      const list = r
        .filter((x) => x.field.trim() !== "")
        .map((x) => ({ field: x.field, direction: x.direction }));
      return list.length === 0 ? undefined : list;
    },
    onChange,
  );
  const patch = (id: string, change: Partial<SortRow>) =>
    update(rows.map((r) => (r.id === id ? { ...r, ...change } : r)));
  return (
    <div className="flex flex-col gap-3">
      {rows.map((row) => (
        <div key={row.id} className="flex gap-2">
          <RemoveButton
            label={m.field_remove_sort()}
            onClick={() => update(rows.filter((r) => r.id !== row.id))}
          />
          <div className="flex min-w-0 flex-1 divide-x overflow-hidden rounded-md border bg-card">
            <Input
              aria-label={m.field_column()}
              placeholder="column"
              value={row.field}
              className={plain}
              onChange={(event) => patch(row.id, { field: event.target.value })}
            />
            <Select
              value={row.direction}
              items={[
                { value: "asc", label: m.field_ascending() },
                { value: "desc", label: m.field_descending() },
              ]}
              onValueChange={(direction) => direction && patch(row.id, { direction })}
            >
              <SelectTrigger aria-label={m.field_direction()} className={`${plain} w-40`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="asc">{m.field_ascending()}</SelectItem>
                <SelectItem value="desc">{m.field_descending()}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      ))}
      <AddZone
        label={m.field_add_sort()}
        onClick={() => update([...rows, { id: nextId(), field: "", direction: "asc" }])}
      />
    </div>
  );
}

// ---- List of text (the cases of a switch) ----

export function ListEditor({
  value,
  onChange,
  placeholder,
  addLabel,
}: {
  value: unknown;
  onChange: (next: string[]) => void;
  placeholder?: string;
  addLabel: string;
}) {
  const list = Array.isArray(value) ? value.map(String) : [];
  return (
    <div className="flex flex-col gap-3">
      {list.map((item, index) => (
        // The list has no ids. The index is the identity.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <div key={index} className="flex items-start gap-2">
          <RemoveButton
            label={item ? m.field_remove_item({ item }) : m.field_remove_item_generic()}
            onClick={() => onChange(list.filter((_, i) => i !== index))}
          />
          <Input
            aria-label={placeholder}
            placeholder={placeholder}
            value={item}
            onChange={(event) =>
              onChange(list.map((x, i) => (i === index ? event.target.value : x)))
            }
          />
        </div>
      ))}
      <AddZone label={addLabel ?? m.field_add_field()} onClick={() => onChange([...list, ""])} />
    </div>
  );
}

// ---- Field pairs: the field of input 1 and the field of input 2 (the Merge node) ----

export type FieldPair = { field1: string; field2?: string };

export function isFieldPairs(value: unknown): value is FieldPair[] {
  return (
    Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.field1 === "string")
  );
}

export function FieldPairsEditor({
  value,
  onChange,
  differentNames,
}: {
  value: FieldPair[] | undefined;
  onChange: (next: FieldPair[]) => void;
  /** True: each pair has a field for input 2 too. */
  differentNames: boolean;
}) {
  const list = value ?? [];
  const update = (index: number, patch: Partial<FieldPair>) =>
    onChange(list.map((pair, i) => (i === index ? { ...pair, ...patch } : pair)));
  return (
    <div className="flex flex-col gap-3">
      {list.map((pair, index) => (
        // The list has no ids. The index is the identity.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <div key={index} className="flex items-start gap-2">
          <RemoveButton
            label={m.field_remove_field_pair()}
            onClick={() => onChange(list.filter((_, i) => i !== index))}
          />
          <Input
            aria-label={differentNames ? m.field_input_1_field() : m.field_field()}
            placeholder={differentNames ? m.field_input_1_field() : m.field_field()}
            value={pair.field1}
            onChange={(event) => update(index, { field1: event.target.value })}
          />
          {differentNames && (
            <Input
              aria-label={m.field_input_2_field()}
              placeholder={m.field_input_2_field()}
              value={pair.field2 ?? ""}
              onChange={(event) => update(index, { field2: event.target.value })}
            />
          )}
        </div>
      ))}
      <AddZone
        label={m.field_add_field_to_match()}
        onClick={() => onChange([...list, { field1: "" }])}
      />
    </div>
  );
}

// ---- Condition: left, operator, right (the If node) ----

const COMPARE = [
  { value: "==", labelKey: "op_is_equal_to" },
  { value: "!=", labelKey: "op_is_not_equal_to" },
  { value: ">", labelKey: "op_is_greater_than" },
  { value: ">=", labelKey: "op_is_greater_or_equal" },
  { value: "<", labelKey: "op_is_less_than" },
  { value: "<=", labelKey: "op_is_less_or_equal" },
];

const COMPARISON = /^\{\{\s*(.+?)\s*(==|!=|>=|<=|>|<)\s*(.+?)\s*\}\}$/;

/** One condition: a comparison, or an expression that is not a comparison. */
type Row =
  | { kind: "compare"; left: string; op: string; right: string }
  | { kind: "raw"; text: string };
type Comparison = Extract<Row, { kind: "compare" }>;
type Combinator = "and" | "or";

const WRAPPED = /^\{\{\s*([^{}]+?)\s*\}\}$/;

/** `{{ $input.a }}` (from a drag) gives `$input.a`. Other text stays as it is. */
function unwrap(text: string): { text: string; wrapped: boolean } {
  const match = WRAPPED.exec(text.trim());
  return match ? { text: match[1] ?? "", wrapped: true } : { text, wrapped: false };
}

/** A path shows as a chip: `$input.a` gives `{{ $input.a }}`. */
const show = (text: string) => (/^\$[\w.[\]"']+$/.test(text) ? `{{ ${text} }}` : text);

function readComparison(value: unknown): Comparison | null {
  if (typeof value !== "string") return null;
  const match = COMPARISON.exec(value);
  if (!match) return null;
  const [, left = "", op = "==", right = ""] = match;
  // A quoted string shows without quotes.
  try {
    const parsed: unknown = JSON.parse(right);
    if (typeof parsed === "string") {
      return { kind: "compare", left: show(left), op, right: parsed };
    }
  } catch {
    // Not JSON: a number, a $input path or an expression part. Show it as it is.
  }
  return { kind: "compare", left: show(left), op, right: show(right) };
}

/** A number, a keyword or a path stays bare. Other text gets quotes. */
function quote(right: string): string {
  const text = right.trim();
  if (text === "" || /^(-?\d+(\.\d+)?|true|false|null|\$[\w.[\]]+|".*")$/.test(text)) return text;
  return JSON.stringify(text);
}

const BLANK: Comparison = { kind: "compare", left: "", op: "==", right: "" };

function readRow(value: unknown): Row {
  if (value === undefined || value === "") return BLANK;
  return readComparison(value) ?? { kind: "raw", text: typeof value === "string" ? value : "" };
}

/** The expression of a row. A value in `{{ }}` is not wrapped again and not quoted. */
function rowText(row: Row): string {
  if (row.kind === "raw") return row.text;
  const left = unwrap(row.left).text.trim();
  if (left === "") return "";
  const right = unwrap(row.right);
  const rightText = right.wrapped ? right.text.trim() : quote(row.right);
  return `{{ ${left} ${row.op} ${rightText || '""'} }}`;
}

type GroupValue = { combinator: Combinator; conditions: unknown[] };

function readGroup(value: unknown): GroupValue | null {
  if (!isRecord(value) || !Array.isArray(value.conditions)) return null;
  if (value.combinator !== "and" && value.combinator !== "or") return null;
  return { combinator: value.combinator, conditions: value.conditions };
}

/** True when the visual editor can show the value: nothing, a comparison, or a group of text. */
export function isCondition(value: unknown): boolean {
  if (value === undefined || value === "") return true;
  if (typeof value === "string") return readComparison(value) !== null;
  const group = readGroup(value);
  return group?.conditions.every((item) => typeof item === "string") === true;
}

export function ConditionEditor({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (next: string | GroupValue | undefined) => void;
}) {
  const [state, setState] = useState<{ rows: Row[]; combinator: Combinator }>(() => {
    const group = readGroup(value);
    if (group) {
      const rows = group.conditions.map(readRow);
      return { rows: rows.length > 0 ? rows : [BLANK], combinator: group.combinator };
    }
    return { rows: [readRow(value)], combinator: "and" };
  });
  const emit = (next: { rows: Row[]; combinator: Combinator }) => {
    setState(next);
    const texts = next.rows.map(rowText);
    if (texts.length === 1) onChange(texts[0] === "" ? undefined : texts[0]);
    else onChange({ combinator: next.combinator, conditions: texts });
  };
  const setRow = (index: number, row: Row) =>
    emit({ ...state, rows: state.rows.map((old, i) => (i === index ? row : old)) });
  const combine = (
    <Select
      value={state.combinator}
      items={[
        { value: "and", label: m.field_and() },
        { value: "or", label: m.field_or() },
      ]}
      onValueChange={(next) => emit({ ...state, combinator: next === "or" ? "or" : "and" })}
    >
      <SelectTrigger aria-label={m.field_combine_with()} className="w-20">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="and">{m.field_and()}</SelectItem>
        <SelectItem value="or">{m.field_or()}</SelectItem>
      </SelectContent>
    </Select>
  );
  return (
    <div className="flex flex-col gap-2">
      {state.rows.map((row, index) => (
        // The rows have no ids. The index is the identity.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <div key={index} className="flex flex-col gap-2">
          {index === 1 && combine}
          {index > 1 && (
            <span className="text-muted-foreground">
              {state.combinator === "or" ? m.field_or() : m.field_and()}
            </span>
          )}
          <div className="flex items-start gap-2">
            <div className="flex min-w-0 flex-1 flex-col divide-y overflow-hidden rounded-md border bg-card">
              {row.kind === "raw" ? (
                <ExpressionInput
                  value={row.text}
                  placeholder="value"
                  className={plain}
                  onChange={(text) => setRow(index, { kind: "raw", text })}
                />
              ) : (
                <>
                  <ExpressionInput
                    value={row.left}
                    placeholder="value"
                    className={plain}
                    onChange={(left) => setRow(index, { ...row, left })}
                  />
                  <Select
                    value={row.op}
                    items={COMPARE.map((o) => ({ value: o.value, label: msg(o.labelKey) }))}
                    onValueChange={(op) => op && setRow(index, { ...row, op })}
                  >
                    <SelectTrigger aria-label={m.field_operator()} className={plainSelect}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {COMPARE.map((op) => (
                        <SelectItem key={op.value} value={op.value}>
                          {msg(op.labelKey)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <ExpressionInput
                    value={row.right}
                    placeholder="value"
                    className={plain}
                    onChange={(right) => setRow(index, { ...row, right })}
                  />
                </>
              )}
            </div>
            {state.rows.length > 1 && (
              <RemoveButton
                label={m.field_remove_condition()}
                onClick={() => emit({ ...state, rows: state.rows.filter((_, i) => i !== index) })}
              />
            )}
          </div>
        </div>
      ))}
      <AddZone
        label={m.field_add_condition()}
        onClick={() => emit({ ...state, rows: [...state.rows, BLANK] })}
      />
    </div>
  );
}
