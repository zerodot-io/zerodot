// SPDX-License-Identifier: AGPL-3.0-only

import {
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Copy01Icon,
  GridIcon,
  Menu01Icon,
  PackageIcon,
  Search01Icon,
  TextFontIcon,
  Tick02Icon,
  ToggleOffIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsIndicator,
  TabsList,
  TabsTrigger,
  toast,
} from "@zerodot/ui";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { m } from "../lib/i18n";
import { extend, startDrag } from "./drag-path";
import { type JsonSelection, JsonView, SELECT_ROOT } from "./json-view";
import { Marked, SearchContext } from "./search-highlight";

type Mode = "schema" | "table" | "json" | "binary";
const MODES: Mode[] = ["schema", "table", "json"];

type Obj = Record<string, unknown>;

function isObject(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isContainer(value: unknown): value is Obj | unknown[] {
  return typeof value === "object" && value !== null;
}

function entriesOf(value: Obj | unknown[]): [string, unknown][] {
  return Array.isArray(value)
    ? value.map((item, index) => [String(index), item])
    : Object.entries(value);
}

function childCount(value: Obj | unknown[]): number {
  return Array.isArray(value) ? value.length : Object.keys(value).length;
}

/** How many children of one level show at first. The button shows the next ones. */
const CHILD_STEP = 100;

/** The button that shows more children of a big level. */
function ShowMore({ hidden, onClick }: { hidden: number; onClick: () => void }) {
  return (
    <Button variant="outline" size="xs" className="my-1" onClick={onClick}>
      Show more ({hidden})
    </Button>
  );
}

type BinaryFile = { key: string; data: string; mimeType: string; fileName?: string };

/** The files under `binary` in one item. */
function binaryFilesOf(item: unknown): BinaryFile[] {
  if (!isObject(item) || !isObject(item.binary)) return [];
  const files: BinaryFile[] = [];
  for (const [key, entry] of Object.entries(item.binary)) {
    if (isObject(entry) && typeof entry.data === "string") {
      files.push({
        key,
        data: entry.data,
        mimeType: typeof entry.mimeType === "string" ? entry.mimeType : "application/octet-stream",
        fileName: typeof entry.fileName === "string" ? entry.fileName : undefined,
      });
    }
  }
  return files;
}

/** Bigger files show a size note and no preview. */
const PREVIEW_MAX_BYTES = 25 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Accepts standard and URL-safe base64, with or without padding. */
function normalizeBase64(data: string): string {
  const compact = data.replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  return compact + "=".repeat((4 - (compact.length % 4)) % 4);
}

function decodeBase64(data: string): Uint8Array<ArrayBuffer> {
  const text = atob(normalizeBase64(data));
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

function base64Size(data: string): number {
  try {
    return decodeBase64(data).length;
  } catch {
    return 0;
  }
}

/** Types that are safe to open in a tab. Others (html, svg, xml, js) could run in the app origin. */
function canView(mimeType: string): boolean {
  const type = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  return (
    [
      "image/png",
      "image/jpeg",
      "image/gif",
      "image/webp",
      "image/avif",
      "application/pdf",
      "text/plain",
    ].includes(type) ||
    type.startsWith("video/") ||
    type.startsWith("audio/")
  );
}

/** Makes a Blob URL from the file, or null if the data is bad. The caller must revoke it. */
function fileUrl(file: BinaryFile, type: string): string | null {
  try {
    return URL.createObjectURL(new Blob([decodeBase64(file.data)], { type }));
  } catch {
    toast.error("File data is not valid");
    return null;
  }
}

function extensionOf(file: BinaryFile): string {
  const dot = file.fileName?.lastIndexOf(".") ?? -1;
  if (file.fileName && dot > 0 && dot < file.fileName.length - 1) {
    return file.fileName.slice(dot + 1).toLowerCase();
  }
  return file.mimeType.split("/")[1]?.split(/[+;]/)[0] ?? "";
}

/** One binary file: details, a preview for image, video and audio, and View and Download buttons. */
function BinaryCard({ file }: { file: BinaryFile }) {
  const bytes = base64Size(file.data);
  const src = `data:${file.mimeType};base64,${normalizeBase64(file.data)}`;
  const kind = file.mimeType.split("/")[0]?.trim().toLowerCase();
  const canPreview = bytes <= PREVIEW_MAX_BYTES;
  const name = file.fileName || file.key;
  const view = () => {
    const url = fileUrl(file, file.mimeType);
    if (!url) return;
    const opened = window.open(url, "_blank");
    if (!opened) {
      URL.revokeObjectURL(url);
      toast.error("Popup blocked");
      return;
    }
    opened.opener = null;
    setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
  };
  const download = () => {
    const url = fileUrl(file, "application/octet-stream");
    if (!url) return;
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const rows: [string, string][] = [
    ["File Name", name],
    ["File Extension", extensionOf(file)],
    ["Mime Type", file.mimeType],
    ["File Size", formatBytes(bytes)],
  ];
  return (
    <div className="flex w-80 max-w-full flex-col gap-2 rounded-md border bg-card p-2">
      <span className="font-medium">{file.key}</span>
      {canPreview && kind === "image" && (
        <img src={src} alt={name} className="max-h-48 self-start rounded" />
      )}
      {canPreview && kind === "video" && (
        // biome-ignore lint/a11y/useMediaCaption: user files have no captions
        <video src={src} controls className="max-h-48 self-start rounded" />
      )}
      {canPreview && kind === "audio" && (
        // biome-ignore lint/a11y/useMediaCaption: user files have no captions
        <audio src={src} controls />
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {rows
          .filter(([, text]) => text !== "")
          .map(([label, text]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-all">{text}</dd>
            </div>
          ))}
      </dl>
      <div className="flex gap-2">
        {canView(file.mimeType) && (
          <Button variant="outline" size="xs" aria-label={`View ${name}`} onClick={view}>
            View
          </Button>
        )}
        <Button variant="outline" size="xs" aria-label={`Download ${name}`} onClick={download}>
          Download
        </Button>
      </div>
    </div>
  );
}

/** The Binary tab: one card for each file, grouped by item. */
function BinaryView({ groups }: { groups: { index: number; files: BinaryFile[] }[] }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto">
      {groups.length === 0 && <span className="text-muted-foreground">No files on this page</span>}
      {groups.map((group) => (
        <div key={group.index} className="flex flex-col gap-2">
          {groups.length > 1 && <span className="text-muted-foreground">Item {group.index}</span>}
          <div className="flex flex-wrap items-start gap-2">
            {group.files.map((file) => (
              <BinaryCard key={file.key} file={file} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** A leaf value as text. Null and empty text show in red italics. */
function Leaf({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === "") {
    return <em className="text-destructive">{value === "" ? "empty" : "null"}</em>;
  }
  return <Marked text={String(value)} />;
}

function TypeIcon({ value }: { value: unknown }) {
  const className = "size-3.5";
  if (Array.isArray(value)) return <HugeiconsIcon icon={Menu01Icon} className={className} />;
  if (isObject(value)) return <HugeiconsIcon icon={PackageIcon} className={className} />;
  if (typeof value === "number") return <HugeiconsIcon icon={GridIcon} className={className} />;
  if (typeof value === "boolean")
    return <HugeiconsIcon icon={ToggleOffIcon} className={className} />;
  return <HugeiconsIcon icon={TextFontIcon} className={className} />;
}

function Chip({ value, label, path }: { value: unknown; label: string; path?: string }) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: mouse drag has no keyboard form
    <span
      draggable={path !== undefined}
      onDragStart={path === undefined ? undefined : (event) => startDrag(event, path)}
      className={cn(
        "inline-flex shrink-0 items-center overflow-hidden rounded-md border bg-card",
        path !== undefined && "cursor-grab active:cursor-grabbing",
      )}
    >
      <span className="border-r px-1.5 py-1 text-muted-foreground">
        <TypeIcon value={value} />
      </span>
      <span className="px-2 py-0.5">
        <Marked text={label} />
      </span>
    </span>
  );
}

function SchemaNode({ label, value, path }: { label: string; value: unknown; path?: string }) {
  const [open, setOpen] = useState(true);
  const [limit, setLimit] = useState(CHILD_STEP);
  if (!isContainer(value)) {
    return (
      <div className="flex items-center gap-2 py-0.5 pl-6">
        <Chip value={value} label={label} path={path} />
        <span className="min-w-0 break-all text-muted-foreground">
          <Leaf value={value} />
        </span>
      </div>
    );
  }
  const Chevron = open ? ArrowDown01Icon : ArrowRight01Icon;
  return (
    <div>
      <div className="flex items-center gap-2 py-0.5">
        <button
          type="button"
          aria-label={open ? "Collapse" : "Expand"}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="grid size-4 place-items-center text-muted-foreground"
        >
          <HugeiconsIcon icon={Chevron} className="size-3.5" />
        </button>
        <Chip value={value} label={label} path={path} />
      </div>
      {open && (
        <div className="pl-6">
          {entriesOf(value)
            .slice(0, limit)
            .map(([key, item]) => (
              <SchemaNode
                key={key}
                label={Array.isArray(value) ? `${label}[${key}]` : key}
                value={item}
                path={path === undefined ? undefined : extend(path, key, Array.isArray(value))}
              />
            ))}
          {childCount(value) > limit && (
            <ShowMore
              hidden={childCount(value) - limit}
              onClick={() => setLimit(limit + CHILD_STEP)}
            />
          )}
        </div>
      )}
    </div>
  );
}

/** The path of item `index`. A list is `$input[0]`. A single object is `$input`. */
function itemPath(root: string | undefined, listed: boolean, index: number) {
  if (root === undefined) return undefined;
  return listed ? `${root}[${index}]` : root;
}

type ViewProps = { items: unknown[]; indexes: number[]; root?: string; listed: boolean };

function SchemaView({ items, indexes, root, listed }: ViewProps) {
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      {items.map((item, index) => {
        const path = itemPath(root, listed, indexes[index] ?? index);
        return isObject(item) ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: items have no id
          <div key={index}>
            {Object.entries(item).map(([key, value]) => (
              <SchemaNode
                key={key}
                label={key}
                value={value}
                path={path === undefined ? undefined : extend(path, key, false)}
              />
            ))}
          </div>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: items have no id
          <SchemaNode key={index} label={`[${index}]`} value={item} path={path} />
        );
      })}
    </div>
  );
}

/** A table cell. Objects and arrays show as indented key and value lines. */
function Cell({ value }: { value: unknown }) {
  const [limit, setLimit] = useState(CHILD_STEP);
  if (!isContainer(value)) return <Leaf value={value} />;
  return (
    <div className="flex flex-col gap-2">
      {entriesOf(value)
        .slice(0, limit)
        .map(([key, item]) => (
          <div key={key} className={isContainer(item) ? undefined : "break-all"}>
            <span className="font-semibold">
              <Marked text={key} />
            </span>
            {isContainer(item) ? (
              <div className="mt-2 pl-3">
                <Cell value={item} />
              </div>
            ) : (
              <>
                <span className="px-1 text-muted-foreground">:</span>
                <Leaf value={item} />
              </>
            )}
          </div>
        ))}
      {childCount(value) > limit && (
        <ShowMore hidden={childCount(value) - limit} onClick={() => setLimit(limit + CHILD_STEP)} />
      )}
    </div>
  );
}

function TableView({ items, indexes, root, listed }: ViewProps) {
  const columns = [...new Set(items.flatMap((item) => (isObject(item) ? Object.keys(item) : [])))];
  const scalar = columns.length === 0;
  const head = "border-r border-b bg-card px-3 py-2 text-left font-semibold last:border-r-0";
  const cell = "border-r px-3 py-2 align-top last:border-r-0";
  return (
    <div className="min-h-0 flex-1 overflow-auto rounded-md border bg-card">
      <table className="w-full border-collapse">
        <thead className="sticky top-0">
          <tr>
            {scalar ? (
              <th className={head}>value</th>
            ) : (
              columns.map((column) => (
                <th
                  key={column}
                  className={cn(head, root !== undefined && "cursor-grab active:cursor-grabbing")}
                  draggable={root !== undefined}
                  onDragStart={
                    root === undefined
                      ? undefined
                      : (event) =>
                          startDrag(
                            event,
                            extend(itemPath(root, listed, indexes[0] ?? 0) ?? root, column, false),
                          )
                  }
                >
                  <Marked text={column} />
                </th>
              ))
            )}
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id
            <tr key={index} className="border-b last:border-b-0">
              {scalar ? (
                <td className={cell}>
                  <Cell value={item} />
                </td>
              ) : (
                columns.map((column) => (
                  <td key={column} className={cell}>
                    {isObject(item) && column in item ? <Cell value={item[column]} /> : null}
                  </td>
                ))
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Node data: item count, Schema, Table and JSON views. */
export function OutputView({
  value,
  actions,
  dragRoot,
  nodeName,
  itemRoot,
}: {
  value: unknown;
  actions?: ReactNode;
  /** When set, keys can be dragged out as expressions that start with this root, e.g. "$input". */
  dragRoot?: string;
  /** The name of the node that owns the data. Paths copy as `$node["name"].data` paths. Without it they start at `$input`. */
  nodeName?: string;
  /** The expression for the whole value, e.g. one port of a join node. Replaces `$input`. */
  itemRoot?: string;
}) {
  const [mode, setMode] = useState<Mode>("json");
  const [copied, setCopied] = useState(false);
  const [selection, setSelection] = useState<JsonSelection>();
  const all = useMemo(() => (Array.isArray(value) ? value : [value]), [value]);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(25);

  // Keep the first index of each item. Drag paths must point at the real item, not its page slot.
  const needle = query.trim().toLowerCase();
  const matched = useMemo(
    () =>
      all
        .map((item, index) => ({ item, index }))
        .filter(
          ({ item }) => !needle || (JSON.stringify(item) ?? "").toLowerCase().includes(needle),
        ),
    [all, needle],
  );
  const pages = Math.max(1, Math.ceil(matched.length / size));
  const current = Math.min(page, pages - 1);
  const shown = useMemo(
    () => matched.slice(current * size, (current + 1) * size),
    [matched, current, size],
  );
  // Stable arrays, so the JSON view does not build its lines again when only a toolbar state changes.
  const items = useMemo(() => shown.map((entry) => entry.item), [shown]);
  const indexes = useMemo(() => shown.map((entry) => entry.index), [shown]);
  const listed = Array.isArray(value);
  const hasBinary = useMemo(() => all.some((item) => binaryFilesOf(item).length > 0), [all]);
  // True when every item is only a binary wrapper with no other meaningful data.
  const binaryOnly = useMemo(
    () =>
      hasBinary &&
      all.every((item) => {
        if (!isObject(item)) return false;
        const keys = Object.keys(item);
        return keys.length === 1 && keys[0] === "binary";
      }),
    [all, hasBinary],
  );
  const binaryGroups = useMemo(
    () =>
      items
        .map((item, position) => ({
          index: indexes[position] ?? position,
          files: binaryFilesOf(item),
        }))
        .filter((group) => group.files.length > 0),
    [items, indexes],
  );
  // The Binary tab goes away when the data has no files.
  const view: Mode = binaryOnly ? "binary" : mode === "binary" && !hasBinary ? "json" : mode;
  useEffect(() => {
    if (mode === "binary" && !hasBinary) setMode("json");
  }, [mode, hasBinary]);
  useEffect(() => {
    if (binaryOnly) setMode("binary");
  }, [binaryOnly]);

  // A new value, page or view clears the selected line.
  // biome-ignore lint/correctness/useExhaustiveDependencies: these values are the reset triggers
  useEffect(() => setSelection(undefined), [value, mode, current, size, needle]);

  const tick = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(tick.current);
    };
  }, []);
  const copyText = async (text: string, success: string) => {
    try {
      if (!navigator.clipboard) throw new Error("Clipboard is not available");
      await navigator.clipboard.writeText(text);
    } catch {
      toast.error(m.output_copy_failed());
      return;
    }
    toast.success(success);
    if (!mounted.current) return;
    setCopied(true);
    clearTimeout(tick.current);
    tick.current = setTimeout(() => setCopied(false), 1500);
  };
  const copySelection = () => {
    const target = selection ? selection.value : value;
    void copyText(
      typeof target === "string" ? target : (JSON.stringify(target, null, 2) ?? ""),
      m.output_copied_selection(),
    );
  };
  // Selected paths start at `$input` and keep the item number, e.g. `$input[7].title`.
  const picked = selection && mode === "json" ? selection.path : SELECT_ROOT;
  const rest = picked.slice(SELECT_ROOT.length);
  // The item path is fixed to one item. In the output panel it names the node.
  const root =
    itemRoot ?? (nodeName === undefined ? SELECT_ROOT : `$node[${JSON.stringify(nodeName)}].data`);
  const itemPath = `${root}${rest}`;
  // The parameter path is relative to the current item, so the item number goes.
  const parameterPath =
    listed && itemRoot === undefined ? `$item${rest.replace(/^\[\d+\]/, "")}` : itemPath;
  const copyItemPath = () => void copyText(`{{ ${itemPath} }}`, m.output_copied_item_path());
  const copyParameterPath = () =>
    void copyText(`{{ ${parameterPath} }}`, m.output_copied_parameter_path());

  return (
    <SearchContext.Provider value={needle}>
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <div className="flex min-w-0 items-center gap-2 overflow-x-auto">
          <span className="shrink-0 text-muted-foreground">
            {needle ? `${matched.length} of ${all.length}` : all.length}{" "}
            {all.length === 1 ? "item" : "items"}
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <Button
              variant="outline"
              size="xs"
              aria-label={m.ui_search()}
              aria-pressed={searching}
              onClick={() => {
                setSearching(!searching);
                setQuery("");
                setPage(0);
              }}
            >
              <HugeiconsIcon icon={Search01Icon} className="size-3.5" />
            </Button>
            {!binaryOnly && (
              <div className="shrink-0">
                <Tabs value={view} onValueChange={(next) => setMode(next as Mode)}>
                  <TabsList>
                    <TabsIndicator />
                    {MODES.map((name) => (
                      <TabsTrigger key={name} value={name} className="capitalize">
                        {name === "json" ? "JSON" : name}
                      </TabsTrigger>
                    ))}
                    {hasBinary && <TabsTrigger value="binary">Binary</TabsTrigger>}
                  </TabsList>
                </Tabs>
              </div>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button variant="outline" size="xs" aria-label={m.output_copy()} />}
              >
                {copied ? (
                  <HugeiconsIcon icon={Tick02Icon} className="size-3.5" />
                ) : (
                  <HugeiconsIcon icon={Copy01Icon} className="size-3.5" />
                )}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={copySelection}>
                  {m.output_copy_selection()}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={copyItemPath}>
                  {m.output_copy_item_path()}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={copyParameterPath}>
                  {m.output_copy_parameter_path()}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {actions}
          </div>
        </div>
        {searching && (
          <InputGroup>
            <InputGroupAddon>
              <HugeiconsIcon icon={Search01Icon} />
            </InputGroupAddon>
            <InputGroupInput
              autoFocus
              value={query}
              placeholder={m.ui_search()}
              aria-label={m.output_search_items()}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(0);
              }}
            />
          </InputGroup>
        )}
        {view === "json" && (
          <JsonView
            value={listed ? items : value}
            indexes={listed ? indexes : undefined}
            root={dragRoot}
            selected={selection?.path}
            onSelect={setSelection}
            className="min-h-0 flex-1 bg-transparent p-0"
          />
        )}
        {view === "binary" && <BinaryView groups={binaryGroups} />}
        {view === "table" && (
          <TableView items={items} indexes={indexes} root={dragRoot} listed={listed} />
        )}
        {view === "schema" && (
          <SchemaView
            items={items.slice(0, 1)}
            indexes={indexes.slice(0, 1)}
            root={dragRoot}
            listed={listed}
          />
        )}
        {view !== "schema" && all.length > 10 && (
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="xs"
              aria-label={m.output_previous_page()}
              disabled={current === 0}
              onClick={() => setPage(current - 1)}
            >
              <HugeiconsIcon icon={ArrowLeft01Icon} className="size-3.5" />
            </Button>
            <span className="px-2 text-muted-foreground tabular-nums">
              {current + 1} / {pages}
            </span>
            <Button
              variant="outline"
              size="xs"
              aria-label={m.output_next_page()}
              disabled={current >= pages - 1}
              onClick={() => setPage(current + 1)}
            >
              <HugeiconsIcon icon={ArrowRight01Icon} className="size-3.5" />
            </Button>
            <div className="ml-auto flex items-center gap-2 text-muted-foreground">
              Page size
              <Select
                value={String(size)}
                onValueChange={(next) => {
                  if (!next) return;
                  setSize(Number(next));
                  setPage(0);
                }}
              >
                <SelectTrigger aria-label={m.output_page_size()} className="w-20">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[10, 25, 50, 100].map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {n}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        )}
      </div>
    </SearchContext.Provider>
  );
}
