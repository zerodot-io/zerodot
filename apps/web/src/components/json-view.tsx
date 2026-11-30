// SPDX-License-Identifier: AGPL-3.0-only
import { ArrowDown01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "@zerodot/ui";
import {
  memo,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { extend, startDrag } from "./drag-path";
import { markText, SearchContext } from "./search-highlight";

const TOKEN =
  /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}[\],]/g;

/** Monaco JSON view. Menlo is the macOS fallback. */
const JSON_FONT = 'Monaco, Menlo, "Courier New", monospace';

const PUNCTUATION = "text-muted-foreground";

/** Show a quote inside a string as `"`, not `\"`. The copy button still gives valid JSON. */
const plain = (text: string) => text.replace(/\\"/g, '"');

/** The JSON tokens of one line, with colors. Search matches are marked. */
function highlight(text: string, query: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    const start = match.index;
    if (start > last) nodes.push(text.slice(last, start));
    const [token, string, colon] = match;
    if (string && colon) {
      nodes.push(
        <span key={start} className="text-foreground">
          {markText(plain(string), query)}
        </span>,
        <span key={`${start}:`} className={PUNCTUATION}>
          {colon}
        </span>,
      );
    } else {
      let color = "text-emerald-700 dark:text-emerald-400";
      if (string) color = "text-violet-700 dark:text-violet-400";
      else if (/^[{}[\],]$/.test(token)) color = PUNCTUATION;
      else if (/^(true|false|null)$/.test(token)) color = "text-sky-700 dark:text-sky-400";
      nodes.push(
        <span key={start} className={color}>
          {markText(string ? plain(token) : token, query)}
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

/** How many lines show at first. More lines show when the end of the list scrolls into view. */
const LINE_STEP = 400;

const GUIDE =
  "repeating-linear-gradient(to right, color-mix(in oklab, currentColor 20%, transparent) 0 1px, transparent 1px 2ch)";

type Row = Line & { index: number };

/** One line. It gets its colors when it renders, so lines that do not show cost nothing. */
const JsonLine = memo(function JsonLine({
  row,
  folded,
  root,
  onToggle,
}: {
  row: Row;
  folded: boolean;
  root?: string;
  onToggle: (index: number) => void;
}) {
  const query = useContext(SearchContext).trim();
  const { index, depth, text, path, end, count, close } = row;
  const nodes = useMemo(() => highlight(text, query), [text, query]);
  const draggable = root !== undefined && path !== undefined;
  return (
    <div className="group/line flex">
      {end === undefined ? (
        <span aria-hidden className="w-4 shrink-0" />
      ) : (
        <button
          type="button"
          aria-label={folded ? "Expand" : "Collapse"}
          aria-expanded={!folded}
          onClick={() => onToggle(index)}
          className={cn(
            "flex h-6 w-4 shrink-0 items-center text-muted-foreground hover:text-foreground",
            !folded && "opacity-0 focus-visible:opacity-100 group-hover/line:opacity-100",
          )}
        >
          <HugeiconsIcon icon={folded ? ArrowRight01Icon : ArrowDown01Icon} className="size-3" />
        </button>
      )}
      <span
        aria-hidden
        className="shrink-0"
        style={{ width: `${depth * 2}ch`, backgroundImage: GUIDE }}
      />
      {/* biome-ignore lint/a11y/noStaticElementInteractions: mouse drag has no keyboard form */}
      <span
        draggable={draggable}
        onDragStart={
          draggable && path !== undefined ? (event) => startDrag(event, path) : undefined
        }
        className={cn(
          "min-w-0 whitespace-pre-wrap break-all rounded-sm",
          draggable && "cursor-grab hover:bg-primary/15 active:cursor-grabbing",
        )}
      >
        {nodes}
        {folded && (
          <button
            type="button"
            onClick={() => onToggle(index)}
            className={cn(PUNCTUATION, "hover:text-foreground")}
          >
            {` … ${count} `}
            {close}
          </button>
        )}
      </span>
    </div>
  );
});

/** Shows more lines when it scrolls into view. A click does the same. */
function MoreLines({ hidden, onMore }: { hidden: number; onMore: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onMore();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [onMore]);
  return (
    <button
      ref={ref}
      type="button"
      onClick={onMore}
      className={cn(PUNCTUATION, "ml-4 hover:text-foreground")}
    >
      Show more lines ({hidden})
    </button>
  );
}

/**
 * A value as JSON text, with syntax colors and a dashed guide for each indent level.
 * Each object and array can collapse to one line. With `root`, every key line can be dragged out as an expression.
 * A big value shows its lines in steps, so the first lines show fast.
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
  const lines = useMemo(
    (): Row[] => toLines(value, root, indexes).map((line, index) => ({ ...line, index })),
    [value, root, indexes],
  );
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
  const [limit, setLimit] = useState(LINE_STEP);
  // biome-ignore lint/correctness/useExhaustiveDependencies: new lines reset the collapsed blocks and the limit
  useEffect(() => {
    setCollapsed(new Set());
    setLimit(LINE_STEP);
  }, [lines]);
  const toggle = useCallback(
    (index: number) =>
      setCollapsed((previous) => {
        const next = new Set(previous);
        if (!next.delete(index)) next.add(index);
        return next;
      }),
    [],
  );
  const more = useCallback(() => setLimit((n) => n + LINE_STEP), []);
  const visible = useMemo(() => {
    if (collapsed.size === 0) return lines;
    let skip = -1;
    return lines.filter((row) => {
      if (row.index <= skip) return false;
      if (row.end !== undefined && collapsed.has(row.index)) skip = row.end;
      return true;
    });
  }, [lines, collapsed]);
  return (
    <pre
      style={{ fontFamily: JSON_FONT }}
      className={cn(
        "overflow-y-auto overflow-x-hidden rounded-md bg-muted p-2 font-mono text-xs leading-6",
        className,
      )}
    >
      {visible.slice(0, limit).map((row) => (
        <JsonLine
          key={row.index}
          row={row}
          folded={row.end !== undefined && collapsed.has(row.index)}
          root={root}
          onToggle={toggle}
        />
      ))}
      {visible.length > limit && <MoreLines hidden={visible.length - limit} onMore={more} />}
    </pre>
  );
}
