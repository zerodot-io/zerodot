// SPDX-License-Identifier: AGPL-3.0-only

import { ArrowDown01Icon, Cancel01Icon, RefreshIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  type ConfigPath,
  configValue,
  dependsOnPath,
  idFromText,
  type LoadedOption,
  type LoadedOptionsPage,
} from "@zerodot/engine";
import { Button, cn, Input, Popover, PopoverContent, PopoverTrigger, Spinner } from "@zerodot/ui";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { m } from "../lib/i18n";
import { ExpressionInput } from "./expression-input";

/** Loads one page of options on the server, with the credential of the node. */
export type OptionsLoad = (input: {
  loader: string;
  config: Record<string, unknown>;
  path: ConfigPath;
  search?: string;
  cursor?: string;
}) => Promise<LoadedOptionsPage>;

/**
 * How the form of a node loads options. `key` names the node type and the credential, so a list
 * of one node is not shown for another. Null where no loader is set: the fields are text fields.
 */
export const OptionsLoadContext = createContext<{ key: string; load: OptionsLoad } | null>(null);

/** The meta of a field with `loadOptions` (see `LoadOptionsField` in @zerodot/engine). */
export type OptionsMeta = {
  loadOptions: string;
  dependsOn?: string[] | string;
  searchable?: boolean;
  urlPattern?: string;
};

const CACHE_MS = 2 * 60_000;
const cache = new Map<string, { at: number; page: Promise<LoadedOptionsPage> }>();

/** A first page, kept for a short time, so the label of a saved value shows at once. */
function cachedFirstPage(key: string, load: () => Promise<LoadedOptionsPage>, fresh: boolean) {
  const found = cache.get(key);
  if (!fresh && found && Date.now() - found.at < CACHE_MS) return found.page;
  const page = load();
  cache.set(key, { at: Date.now(), page });
  page.catch(() => cache.delete(key));
  return page;
}

const isExpression = (value: unknown) => typeof value === "string" && value.includes("{{");

const dependsOnOf = (meta: OptionsMeta) =>
  meta.dependsOn === undefined
    ? []
    : Array.isArray(meta.dependsOn)
      ? meta.dependsOn
      : [meta.dependsOn];

type Props = {
  id: string;
  meta: OptionsMeta;
  value: unknown;
  /** The whole config of the node. The loader reads the values that it depends on. */
  config: Record<string, unknown>;
  /** Where the field is in the config. */
  path: ConfigPath;
  multiple: boolean;
  /** The field holds numbers. A typed number is saved as a number. */
  numeric: boolean;
  placeholder?: string;
  onChange: (next: unknown) => void;
};

/**
 * A field whose options load from a service when the user opens the list. The user can always
 * type a value or an expression instead, so a saved ID still works when the list cannot load.
 */
export function OptionsField(props: Props) {
  const source = useContext(OptionsLoadContext);
  const { meta, config, multiple, path } = props;
  const deps = dependsOnOf(meta);
  const depValues = deps.map((dep) => configValue(config, dependsOnPath(dep, path)));
  // A loader cannot read an expression. It resolves only in a run.
  const blocked = deps.filter((_, index) => {
    const one = depValues[index];
    return isExpression(one) || one === undefined || one === "";
  });
  const baseKey = source
    ? `${source.key}|${meta.loadOptions}|${JSON.stringify(path)}|${JSON.stringify(depValues)}`
    : "";
  const pathRef = useRef(path);
  pathRef.current = path;

  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<LoadedOption[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const latest = useRef(0);
  // The loader gets the newest config. The list key holds only what the list depends on.
  const configRef = useRef(config);
  configRef.current = config;

  const remoteSearch = meta.searchable === true ? search.trim() : "";
  const listKey = `${baseKey}|${remoteSearch}`;

  const load = useCallback(
    async (options: { fresh?: boolean; cursor?: string } = {}) => {
      if (!source) return;
      const call = ++latest.current;
      setLoading(true);
      setError(null);
      const request = () =>
        source.load({
          loader: meta.loadOptions,
          config: configRef.current,
          path: pathRef.current,
          search: remoteSearch || undefined,
          cursor: options.cursor,
        });
      try {
        const page = options.cursor
          ? await request()
          : await cachedFirstPage(listKey, request, options.fresh === true);
        if (call !== latest.current) return;
        setOptions((before) => (options.cursor ? [...before, ...page.options] : page.options));
        setNextCursor(page.nextCursor);
        setLoadedKey(listKey);
      } catch (caught) {
        if (call !== latest.current) return;
        setError(caught instanceof Error ? caught.message : m.options_could_not_load());
        setLoadedKey(listKey);
      } finally {
        if (call === latest.current) setLoading(false);
      }
    },
    [source, meta.loadOptions, listKey, remoteSearch],
  );

  const hasValue = Array.isArray(props.value)
    ? props.value.length > 0
    : props.value !== undefined && props.value !== "" && !isExpression(props.value);

  // Load when the list opens, when what it depends on changes, and (for the label) when a value
  // is set. A search waits for the user to stop typing.
  useEffect(() => {
    if (!source || blocked.length > 0 || loadedKey === listKey) return;
    if (!open && !hasValue) return;
    const timer = setTimeout(() => void load(), remoteSearch ? 300 : 0);
    return () => clearTimeout(timer);
  }, [source, blocked.length, loadedKey, listKey, open, hasValue, load, remoteSearch]);

  if (!source) return <PlainField {...props} />;

  const shown =
    meta.searchable === true || search.trim() === ""
      ? options
      : options.filter((option) =>
          `${option.label} ${option.value}`.toLowerCase().includes(search.trim().toLowerCase()),
        );
  const labelOf = (value: unknown) =>
    options.find((option) => String(option.value) === String(value))?.label;
  const picked = (value: string | number) =>
    Array.isArray(props.value)
      ? props.value.some((one) => String(one) === String(value))
      : String(props.value ?? "") === String(value);

  const toValue = (text: string): unknown => {
    if (isExpression(text)) return text;
    const id = idFromText(text, meta.urlPattern);
    return props.numeric && id.trim() !== "" && !Number.isNaN(Number(id)) ? Number(id) : id;
  };

  const choose = (value: string | number) => {
    if (!multiple) {
      props.onChange(value);
      setOpen(false);
      return;
    }
    const list = Array.isArray(props.value) ? props.value : [];
    const next = picked(value)
      ? list.filter((one) => String(one) !== String(value))
      : [...list, value];
    props.onChange(next.length > 0 ? next : undefined);
  };

  const typed = search.trim();
  const list = (
    <PopoverContent align="end" className="flex w-80 flex-col gap-1 p-1">
      <div className="flex items-center gap-1">
        <Input
          autoFocus
          aria-label={m.ui_search()}
          placeholder={multiple ? m.options_search_or_type() : m.ui_search()}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && multiple && typed !== "") {
              event.preventDefault();
              choose(toValue(typed) as string | number);
              setSearch("");
            }
          }}
        />
        <Button
          variant="ghost"
          size="icon"
          aria-label={m.options_load_again()}
          disabled={loading || blocked.length > 0}
          onClick={() => void load({ fresh: true })}
        >
          <HugeiconsIcon icon={RefreshIcon} />
        </Button>
      </div>
      <div className="flex max-h-72 flex-col overflow-y-auto">
        {blocked.length > 0 ? (
          <p className="p-2 text-muted-foreground">
            Set {blocked.map((dep) => dep.replace(/^\./, "")).join(", ")} first.
          </p>
        ) : error ? (
          <p className="p-2 text-destructive">{error}</p>
        ) : loading && options.length === 0 ? (
          <span className="flex items-center gap-2 p-2 text-muted-foreground">
            <Spinner /> Loading
          </span>
        ) : shown.length === 0 && loadedKey === listKey ? (
          <p className="p-2 text-muted-foreground">{m.options_no_options()}</p>
        ) : (
          shown.map((option) => (
            <button
              key={String(option.value)}
              type="button"
              onClick={() => choose(option.value)}
              className="flex items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-secondary"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className={cn("truncate", option.description && "font-medium")}>
                  {option.label}
                </span>
                {option.description && (
                  <span className="text-muted-foreground">{option.description}</span>
                )}
              </span>
              {picked(option.value) && (
                <HugeiconsIcon icon={Tick02Icon} className="mt-0.5 size-4" />
              )}
            </button>
          ))
        )}
        {multiple && typed !== "" && !shown.some((option) => String(option.value) === typed) && (
          <button
            type="button"
            onClick={() => {
              choose(toValue(typed) as string | number);
              setSearch("");
            }}
            className="rounded-md px-2 py-1.5 text-left text-muted-foreground hover:bg-secondary"
          >
            Add "{typed}"
          </button>
        )}
        {nextCursor && !error && (
          <Button
            variant="ghost"
            disabled={loading}
            onClick={() => void load({ cursor: nextCursor })}
          >
            {loading ? "Loading" : "{m.options_load_more()}"}
          </Button>
        )}
      </div>
    </PopoverContent>
  );

  const trigger = (
    <PopoverTrigger
      render={<Button variant="outline" size="icon" aria-label={m.options_pick_from_list()} />}
    >
      <HugeiconsIcon icon={ArrowDown01Icon} />
    </PopoverTrigger>
  );

  if (multiple && (props.value === undefined || Array.isArray(props.value))) {
    const values = Array.isArray(props.value) ? props.value : [];
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <div className="flex items-start gap-2">
          <div className="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-1.5 rounded-lg border p-1">
            {values.length === 0 && (
              <span className="px-1.5 text-muted-foreground">{props.placeholder ?? "None"}</span>
            )}
            {values.map((one) => (
              <span
                key={String(one)}
                className="flex items-center gap-1.5 rounded-md bg-secondary px-2 py-0.5"
              >
                {labelOf(one) ?? String(one)}
                <button
                  type="button"
                  aria-label={`Remove ${labelOf(one) ?? String(one)}`}
                  onClick={() => {
                    const next = values.filter((other) => other !== one);
                    props.onChange(next.length > 0 ? next : undefined);
                  }}
                >
                  <HugeiconsIcon icon={Cancel01Icon} className="size-3" />
                </button>
              </span>
            ))}
          </div>
          {trigger}
        </div>
        {list}
      </Popover>
    );
  }

  const text = props.value === undefined || props.value === null ? "" : String(props.value);
  const label = hasValue && !multiple ? labelOf(props.value) : undefined;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="flex flex-col gap-1">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <ExpressionInput
              id={props.id}
              value={text}
              placeholder={props.placeholder ?? "Pick from the list, or type an ID"}
              onChange={(next) => props.onChange(next === "" ? undefined : toValue(next))}
            />
          </div>
          {trigger}
        </div>
        {label !== undefined && label !== text && (
          <span className="text-muted-foreground text-xs">{label}</span>
        )}
      </div>
      {list}
    </Popover>
  );
}

/** The field when the form has no loader (for example on a run page): a text field. */
function PlainField({ id, value, multiple, numeric, placeholder, onChange, meta }: Props) {
  if (multiple && Array.isArray(value)) {
    return (
      <span className="flex flex-wrap gap-1.5">
        {value.map((one) => (
          <span key={String(one)} className="rounded-md bg-secondary px-2 py-0.5">
            {String(one)}
          </span>
        ))}
      </span>
    );
  }
  return (
    <ExpressionInput
      id={id}
      value={value === undefined || value === null ? "" : String(value)}
      placeholder={placeholder}
      onChange={(next) => {
        if (next === "") return onChange(undefined);
        if (isExpression(next)) return onChange(next);
        const id = idFromText(next, meta.urlPattern);
        onChange(numeric && id.trim() !== "" && !Number.isNaN(Number(id)) ? Number(id) : id);
      }}
    />
  );
}
