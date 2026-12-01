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
  useLayoutEffect,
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

/** The root of selection paths. Drag paths swap it for the `root` prop. */
export const SELECT_ROOT = "$input";

/** A selected line: its path from `$input` and its value. */
export type JsonSelection = { path: string; value: unknown };

type Line = {
  text: string;
  depth: number;
  /** The path from `$input`. Set on every line that starts a value. */
  path?: string;
  value?: unknown;
  /** On an opening line: the index of its closing line. */
  end?: number;
  /** On an opening line: the label to show when the block is collapsed. */
  count?: string;
  /** On an opening line: the text of its closing line. */
  close?: string;
};

/** The lines of `JSON.stringify(value, null, 2)`. A line that starts a value knows its path and value. */
function toLines(value: unknown, indexes?: number[]): Line[] {
  const lines: Line[] = [];
  const walk = (
    item: unknown,
    depth: number,
    key: string | undefined,
    path: string | undefined,
    comma: string,
  ) => {
    const prefix = key === undefined ? "" : `${JSON.stringify(key)}: `;
    const own = path;
    if (typeof item === "object" && item !== null) {
      const list = Array.isArray(item);
      const open = list ? "[" : "{";
      const close = list ? "]" : "}";
      const entries = list
        ? item.map((child, index): [string, unknown] => [String(index), child])
        : Object.entries(item).filter(([, child]) => child !== undefined);
      if (entries.length === 0) {
        lines.push({ text: `${prefix}${open}${close}${comma}`, depth, path: own, value: item });
        return;
      }

      const count = `${entries.length} ${list ? "item" : "key"}${entries.length === 1 ? "" : "s"}`;
      const opener: Line = { text: `${prefix}${open}`, depth, path: own, value: item, count };
      lines.push(opener);
      entries.forEach(([childKey, child], index) => {
        const childPath = extend(
          path ?? SELECT_ROOT,
          depth === 0 && list && indexes ? String(indexes[Number(childKey)] ?? childKey) : childKey,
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
      value: item,
    });
  };
  // A page of a list has no path of its own. Only its items have.
  walk(value, 0, undefined, indexes ? undefined : SELECT_ROOT, "");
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
  selected,
  selectable,
  onToggle,
  onSelect,
}: {
  row: Row;
  folded: boolean;
  root?: string;
  selected: boolean;
  selectable: boolean;
  onToggle: (index: number) => void;
  onSelect: (row: Row) => void;
}) {
  const query = useContext(SearchContext).trim();
  const { index, depth, text, path, end, count, close } = row;
  const nodes = useMemo(() => highlight(text, query), [text, query]);
  const draggable = root !== undefined && path !== undefined;
  const dragPath = draggable ? `${root}${path.slice(SELECT_ROOT.length)}` : undefined;
  const pickable = selectable && path !== undefined;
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
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it is a button when it can be selected. Drag has no keyboard form */}
      {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: the role is set when aria-pressed is */}
      <span
        draggable={draggable}
        role={pickable ? "button" : undefined}
        tabIndex={pickable ? 0 : undefined}
        aria-pressed={pickable ? selected : undefined}
        onClick={
          pickable
            ? (event) => {
                // A drag over this line's text must not toggle the selection.
                const sel = window.getSelection();
                if (sel && !sel.isCollapsed && sel.containsNode(event.currentTarget, true)) return;
                onSelect(row);
              }
            : undefined
        }
        onKeyDown={
          pickable
            ? (event) => {
                if (event.target !== event.currentTarget || event.repeat) return;
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                onSelect(row);
              }
            : undefined
        }
        onDragStart={dragPath === undefined ? undefined : (event) => startDrag(event, dragPath)}
        className={cn(
          "min-w-0 whitespace-pre-wrap break-all rounded-sm",
          pickable && "cursor-pointer hover:bg-primary/10",
          draggable && "cursor-grab hover:bg-primary/15 active:cursor-grabbing",
          selected && "bg-primary/25 hover:bg-primary/25",
        )}
      >
        {nodes}
      </span>
      {folded && (
        <button
          type="button"
          onClick={() => onToggle(index)}
          className={cn(PUNCTUATION, "whitespace-pre hover:text-foreground")}
        >
          {` … ${count} `}
          {close}
        </button>
      )}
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
  selected,
  onSelect,
}: {
  value: unknown;
  className?: string;
  root?: string;
  /** The path of the selected line. A click on a line selects it. A click on it again clears it. */
  selected?: string;
  onSelect?: (selection: JsonSelection | undefined) => void;
  /** Real item numbers when `value` is one page of a list. Drag paths use them. */
  indexes?: number[];
}) {
  const lines = useMemo(
    (): Row[] => toLines(value, indexes).map((line, index) => ({ ...line, index })),
    [value, indexes],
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
  // Refs keep `select` stable, so a change of the selection does not render every line.
  const selectedRef = useRef(selected);
  const onSelectRef = useRef(onSelect);
  useLayoutEffect(() => {
    selectedRef.current = selected;
    onSelectRef.current = onSelect;
  });
  const select = useCallback((row: Row) => {
    if (row.path === undefined) return;
    onSelectRef.current?.(
      row.path === selectedRef.current ? undefined : { path: row.path, value: row.value },
    );
  }, []);
  // A fold that hides the selected line clears the selection.
  useEffect(() => {
    if (selected === undefined || collapsed.size === 0) return;
    const target = lines.findIndex((row) => row.path === selected);
    if (target < 0) return;
    for (const index of collapsed) {
      const end = lines[index]?.end;
      if (end !== undefined && index < target && target <= end) {
        onSelectRef.current?.(undefined);
        return;
      }
    }
  }, [collapsed, lines, selected]);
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
          selected={selected !== undefined && row.path === selected}
          selectable={onSelect !== undefined}
          onToggle={toggle}
          onSelect={select}
        />
      ))}
      {visible.length > limit && <MoreLines hidden={visible.length - limit} onMore={more} />}
    </pre>
  );
}
