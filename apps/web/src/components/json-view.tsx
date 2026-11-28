// SPDX-License-Identifier: AGPL-3.0-only
import { ArrowDown01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "@zerodot/ui";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { extend, startDrag } from "./drag-path";
import { Marked } from "./search-highlight";

const TOKEN =
  /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}[\],]/g;

/** Monaco JSON view. Menlo is the macOS fallback. */
const JSON_FONT = 'Monaco, Menlo, "Courier New", monospace';

const PUNCTUATION = "text-muted-foreground";

/** Show a quote inside a string as `"`, not `\"`. The copy button still gives valid JSON. */
const plain = (text: string) => text.replace(/\\"/g, '"');

function highlight(text: string, offset: number): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    const start = match.index;
    if (start > last) nodes.push(text.slice(last, start));
    const [token, string, colon] = match;
    const key = offset + start;
    if (string && colon) {
      nodes.push(
        <span key={key} className="text-foreground">
          <Marked text={plain(string)} />
        </span>,
        <span key={`${key}:`} className={PUNCTUATION}>
          {colon}
        </span>,
      );
    } else {
      let color = "text-emerald-700 dark:text-emerald-400";
      if (string) color = "text-violet-700 dark:text-violet-400";
      else if (/^[{}[\],]$/.test(token)) color = PUNCTUATION;
      else if (/^(true|false|null)$/.test(token)) color = "text-sky-700 dark:text-sky-400";
      nodes.push(
        <span key={key} className={color}>
          <Marked text={string ? plain(token) : token} />
        </span>,
      );
    }
    last = start + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

type Line = {
  text: string;
  depth: number;
  path?: string;
  /** On an opening line: the index of its closing line. */
  end?: number;
  /** On an opening line: the label to show when the block is collapsed. */
  count?: string;
  /** On an opening line: the text of its closing line. */
  close?: string;
};

/** The lines of `JSON.stringify(value, null, 2)`. A line with a key knows its expression path. */
function toLines(value: unknown, root?: string, indexes?: number[]): Line[] {
  const lines: Line[] = [];
  const walk = (
    item: unknown,
    depth: number,
    key: string | undefined,
    path: string | undefined,
    comma: string,
  ) => {
    const prefix = key === undefined ? "" : `${JSON.stringify(key)}: `;
    const own = key === undefined ? undefined : path;
    if (typeof item === "object" && item !== null) {
      const list = Array.isArray(item);
      const open = list ? "[" : "{";
      const close = list ? "]" : "}";
      const entries = list
        ? item.map((child, index): [string, unknown] => [String(index), child])
        : Object.entries(item).filter(([, child]) => child !== undefined);
      if (entries.length === 0) {
        lines.push({ text: `${prefix}${open}${close}${comma}`, depth, path: own });
        return;
      }

      const count = `${entries.length} ${list ? "item" : "key"}${entries.length === 1 ? "" : "s"}`;
      const opener: Line = { text: `${prefix}${open}`, depth, path: own, count };
      lines.push(opener);
      entries.forEach(([childKey, child], index) => {
        const childPath =
          path === undefined
            ? undefined
            : extend(
                path,
                depth === 0 && list && indexes
                  ? String(indexes[Number(childKey)] ?? childKey)
                  : childKey,
                list,
              );
        walk(
          child,
          depth + 1,
          list ? undefined : childKey,
          childPath,
          index < entries.length - 1 ? "," : "",
        );
      });
      opener.end = lines.length;
      opener.close = `${close}${comma}`;
      lines.push({ text: `${close}${comma}`, depth });
      return;
    }
    lines.push({
      text: `${prefix}${JSON.stringify(item) ?? "undefined"}${comma}`,
      depth,
      path: own,
    });
  };
  walk(value, 0, undefined, root, "");
  return lines;
}

/**
 * A value as JSON text, with syntax colors and a dashed guide for each indent level.
 * Each object and array can collapse to one line. With `root`, every key line can be dragged out as an expression.
 */
export function JsonView({
  value,
  className,
  root,
  indexes,
}: {
  value: unknown;
  className?: string;
  root?: string;
  /** Real item numbers when `value` is one page of a list. Drag paths use them. */
  indexes?: number[];
}) {
  const lines = useMemo(() => {
    let offset = 0;
    return toLines(value, root, indexes).map((line, index) => {
      const row = { ...line, index, nodes: highlight(line.text, offset), offset };
      offset += line.text.length + 1;
      return row;
    });
  }, [value, root, indexes]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
  // biome-ignore lint/correctness/useExhaustiveDependencies: new lines reset the collapsed blocks
  useEffect(() => setCollapsed(new Set()), [lines]);
  const toggle = (index: number) =>
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (!next.delete(index)) next.add(index);
      return next;
    });
  let skip = -1;
  const visible = lines.filter((row) => {
    if (row.index <= skip) return false;
    if (row.end !== undefined && collapsed.has(row.index)) skip = row.end;
    return true;
  });
  return (
    <pre
      style={{ fontFamily: JSON_FONT }}
      className={cn(
        "overflow-y-auto overflow-x-hidden rounded-md bg-muted p-2 font-mono text-xs leading-6",
        className,
      )}
    >
      {visible.map(({ index, depth, nodes, offset, path, end, count, close }) => {
        const folded = end !== undefined && collapsed.has(index);
        return (
          <div key={offset} className="group/line flex">
            {end === undefined ? (
              <span aria-hidden className="w-4 shrink-0" />
            ) : (
              <button
                type="button"
                aria-label={folded ? "Expand" : "Collapse"}
                aria-expanded={!folded}
                onClick={() => toggle(index)}
                className={cn(
                  "flex h-6 w-4 shrink-0 items-center text-muted-foreground hover:text-foreground",
                  !folded && "opacity-0 focus-visible:opacity-100 group-hover/line:opacity-100",
                )}
              >
                <HugeiconsIcon
                  icon={folded ? ArrowRight01Icon : ArrowDown01Icon}
                  className="size-3"
                />
              </button>
            )}
            <span
              aria-hidden
              className="shrink-0"
              style={{
                width: `${depth * 2}ch`,
                backgroundImage:
                  "repeating-linear-gradient(to right, color-mix(in oklab, currentColor 20%, transparent) 0 1px, transparent 1px 2ch)",
              }}
            />
            {/* biome-ignore lint/a11y/noStaticElementInteractions: mouse drag has no keyboard form */}
            <span
              draggable={root !== undefined && path !== undefined}
              onDragStart={
                root === undefined || path === undefined
                  ? undefined
                  : (event) => startDrag(event, path)
              }
              className={cn(
                "min-w-0 whitespace-pre-wrap break-all rounded-sm",
                root !== undefined &&
                  path !== undefined &&
                  "cursor-grab hover:bg-primary/15 active:cursor-grabbing",
              )}
            >
              {nodes}
              {folded && (
                <button
                  type="button"
                  onClick={() => toggle(index)}
                  className={cn(PUNCTUATION, "hover:text-foreground")}
                >
                  {` … ${count} `}
                  {close}
                </button>
              )}
            </span>
          </div>
        );
      })}
    </pre>
  );
}
