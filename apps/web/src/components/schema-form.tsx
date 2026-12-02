// SPDX-License-Identifier: AGPL-3.0-only

import { ArrowDown01Icon, Cancel01Icon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  type ConfigPath,
  type FieldSpec,
  type ItemIcon,
  isRequired,
  isVisible,
  type RequiredRules,
  type ShowRules,
} from "@zerodot/engine";
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Field,
  FieldLabel,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from "@zerodot/ui";
import { Fragment, useEffect, useState } from "react";
import { isCondition } from "../lib/condition-rows";
import { fieldLabel } from "../lib/field-label";
import { m } from "../lib/i18n";
import { columnOptions, prefillRow } from "../lib/table-prefill";
import { CodeEditor } from "./code-editor";
import { CronField } from "./cron-field";
import { ExpressionInput } from "./expression-input";
import { ConditionsEditor, FieldCollectionEditor } from "./field-collection";
import { ItemIconView } from "./node-icon";
import { OptionsField } from "./options-field";
import { TimezoneSelect } from "./timezone-select";
import {
  ConditionEditor,
  FieldPairsEditor,
  FieldsEditor,
  FilterEditor,
  formatAny,
  isFieldPairs,
  isFlatFilter,
  isRecord,
  isSortList,
  ListEditor,
  parseAny,
  SortEditor,
} from "./visual-fields";

type JsonSchema = {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  /** A fixed value. A tagged union (`z.discriminatedUnion`) tags each branch with it. */
  const?: unknown;
  /** The branches of a tagged union. */
  oneOf?: JsonSchema[];
  enum?: unknown[];
  items?: JsonSchema;
  additionalProperties?: JsonSchema | boolean;
  default?: unknown;
  /** Set with .meta({ ui: "code" }) in the Zod schema. */
  ui?: string;
  /** The form of a nested field. Set with `ui: "field-collection"`. */
  fieldSpec?: FieldSpec;
  /** The label of the field. The default is the key. */
  title?: string;
  description?: string;
  /** Hint text of an empty text field. */
  placeholder?: string;
  /** The text of each enum value. The default is the value. */
  labels?: Record<string, string>;
  /** A line under each enum value in a select or multi select. */
  hints?: Record<string, string>;
  /** An icon for each enum value, by value. Shows before the text in a select or multi select. */
  icons?: Record<string, ItemIcon>;
  /** Shows under "Options", after the user adds it, like the options of a node. */
  option?: boolean;
  /** `table-column`: which columns of the picked table to offer. */
  columns?: "unique" | "all";
  /** `table-column`: offer `id` too. */
  idOption?: boolean;
  /** Enum values that show only under a rule, by value. For example the inputs a node has. */
  optionRules?: Record<string, ShowRules>;
  /** `fields`: fill the keys with the columns of the picked table. */
  prefill?: "columns";
  /** The options load from a service with this loader of the node (node SDK 1.7). */
  loadOptions?: string;
  dependsOn?: string[] | string;
  searchable?: boolean;
  urlPattern?: string;
  /** The keys that the schema needs. Zod sets it for fields with no default. */
  required?: string[];
} & RequiredRules;
// `showWhen` and `hideWhen` are set with .meta({ showWhen: { operation: ["get"] } }).
// The field shows when a value matches (see `isVisible` in @zerodot/engine).

/** Picks a data table. The value is the id. A value that is an expression stays as it is. */
function TablePicker({
  id,
  value,
  tables,
  onChange,
}: {
  id: string;
  value: string;
  tables: TableHint[];
  onChange: (value: string) => void;
}) {
  const current = tables.find((t) => t.id === value || t.name === value);
  return (
    <div className="flex flex-col gap-1">
      {tables.length === 0 || (value !== "" && !current) ? (
        <ExpressionInput id={id} value={value} onChange={onChange} />
      ) : (
        <Select
          value={current?.id ?? ""}
          items={tables.map((t) => ({ value: t.id, label: t.name }))}
          onValueChange={(next) => next && onChange(next)}
        >
          <SelectTrigger id={id}>
            <SelectValue placeholder={m.row_pick_table()} />
          </SelectTrigger>
          <SelectContent>
            {tables.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {t.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {tables.length === 0 && (
        <span className="text-muted-foreground">
          No data tables yet. Create one in Data tables.
        </span>
      )}
      {current && (
        <span className="font-mono text-muted-foreground text-xs">
          {current.columns
            .map((c) => `${c.key}: ${c.type}${c.unique ? " (unique)" : ""}`)
            .join(", ")}
        </span>
      )}
    </div>
  );
}

/** Picks a column of the table that the node uses. Without a known table it is a text field. */
function ColumnPicker({
  id,
  value,
  options,
  onChange,
}: {
  id: string;
  value: string;
  /** The keys to pick from. Empty when the table is not known. */
  options: string[];
  onChange: (value: string) => void;
}) {
  if (options.length === 0 || (value !== "" && !options.includes(value))) {
    return <ExpressionInput id={id} value={value} onChange={onChange} />;
  }
  return (
    <Select
      value={value}
      items={options.map((key) => ({ value: key, label: key }))}
      onValueChange={(next) => next && onChange(next)}
    >
      <SelectTrigger id={id}>
        <SelectValue placeholder={m.row_pick_column()} />
      </SelectTrigger>
      <SelectContent>
        {options.map((key) => (
          <SelectItem key={key} value={key}>
            {key}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Picks another workflow. The value is the id. A value that is an expression stays as it is. */
function WorkflowPicker({
  id,
  value,
  workflows,
  onChange,
}: {
  id: string;
  value: string;
  workflows: WorkflowHint[];
  onChange: (value: string) => void;
}) {
  const current = workflows.find((w) => w.id === value);
  if (workflows.length === 0 || (value !== "" && !current)) {
    return <ExpressionInput id={id} value={value} onChange={onChange} />;
  }
  return (
    <Select
      value={current?.id ?? ""}
      items={workflows.map((w) => ({ value: w.id, label: w.name }))}
      onValueChange={(next) => next && onChange(next)}
    >
      <SelectTrigger id={id}>
        <SelectValue placeholder={m.row_pick_workflow()} />
      </SelectTrigger>
      <SelectContent>
        {workflows.map((w) => (
          <SelectItem key={w.id} value={w.id}>
            {w.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A workflow the node form can pick. */
export type WorkflowHint = { id: string; name: string };

/** A data table the node form can pick. */
export type TableHint = {
  id: string;
  name: string;
  columns: { key: string; type: string; unique: boolean }[];
};

type Props = {
  /** Shown right after a field, by key. For example a credential picker after its auth type. */
  after?: Record<string, React.ReactNode>;
  tables?: TableHint[];
  workflows?: WorkflowHint[];
  /** The time zone a cron trigger uses when it sets none. */
  defaultTimezone?: string;
  schema: unknown;
  value: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  /** For a nested form: where its object is in the config, and the whole config. */
  path?: ConfigPath;
  root?: Record<string, unknown>;
  /** Every field shows under "Options", after the user adds it (a group of optional fields). */
  allOptions?: boolean;
};

function AnyField({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  const [text, setText] = useState(() => formatAny(value));
  useEffect(() => {
    if (JSON.stringify(parseAny(text)) !== JSON.stringify(value)) setText(formatAny(value));
  }, [value, text]);
  return (
    <ExpressionInput
      multiline
      value={text}
      onChange={(next) => {
        setText(next);
        onChange(parseAny(next));
      }}
    />
  );
}

function typeOf(schema: JsonSchema): string | undefined {
  return Array.isArray(schema.type) ? schema.type[0] : schema.type;
}

/**
 * The branch of a tagged union that matches the value, with the tag field hidden.
 * With no match, the branch that has a default tag, or the first one.
 * A schema that is not a union stays as it is.
 */
export function resolveUnion(schema: JsonSchema, value: Record<string, unknown>): JsonSchema {
  const branches = schema.oneOf;
  if (!branches || schema.properties) return schema;
  const tags = (branch: JsonSchema) =>
    Object.entries(branch.properties ?? {}).filter(([, prop]) => prop.const !== undefined);
  const matches = branches.find(
    (branch) =>
      tags(branch).every(([key, prop]) => value[key] === prop.const) && tags(branch).length > 0,
  );
  const defaulted = branches.find((branch) =>
    Object.values(branch.properties ?? {}).some(
      (prop) => prop.const !== undefined && prop.default !== undefined,
    ),
  );
  const branch = matches ?? defaulted ?? branches[0];
  if (!branch) return schema;
  const properties = Object.fromEntries(
    Object.entries(branch.properties ?? {}).map(([key, prop]) =>
      prop.const !== undefined ? [key, { ...prop, ui: "hidden" }] : [key, prop],
    ),
  );
  return { ...branch, properties };
}

/** Builds a form from the JSON Schema of a node config. The Zod schema is the only source. */
export function SchemaForm({
  schema,
  value,
  onChange,
  after,
  tables = [],
  workflows = [],
  defaultTimezone = "UTC",
  path = [],
  root,
  allOptions = false,
}: Props) {
  const properties = resolveUnion(schema as JsonSchema, value).properties ?? {};
  const isOption = (prop: JsonSchema) => allOptions || prop.option === true;
  // An option that the user added and left empty is not in the value yet.
  const [added, setAdded] = useState<string[]>([]);
  const set = (key: string, next: unknown) => {
    const copy = { ...value };
    if (next === undefined || next === "") delete copy[key];
    else copy[key] = next;
    onChange(copy);
  };
  const findTable = (ref: unknown) =>
    typeof ref === "string" ? tables.find((t) => t.id === ref || t.name === ref) : undefined;
  const withDefaults: Record<string, unknown> = { ...value };
  for (const [key, prop] of Object.entries(properties)) {
    if (withDefaults[key] === undefined && prop.default !== undefined)
      withDefaults[key] = prop.default;
  }
  const read = (other: string) => value[other] ?? properties[other]?.default;
  const visible = (prop: JsonSchema) => isVisible(prop, read);
  // The same rule as the save check: Zod needs the field, or its required meta holds.
  const needed = (key: string, prop: JsonSchema) =>
    (schema as JsonSchema).required?.includes(key) === true || isRequired(prop, read);
  const config = root ?? withDefaults;
  // A nested form passes the same pickers on.
  const nested = (props: Pick<Props, "schema" | "value" | "onChange" | "path" | "allOptions">) => (
    <SchemaForm
      {...props}
      root={config}
      tables={tables}
      workflows={workflows}
      defaultTimezone={defaultTimezone}
    />
  );

  const field = (key: string, prop: JsonSchema, onRemove?: () => void) => {
    const current = value[key];
    const type = typeOf(prop);
    const id = `field-${[...path, key].join("-")}`;
    let control: React.ReactNode;
    const itemType = prop.items ? typeOf(prop.items) : undefined;
    const scalar = (one: string | undefined) =>
      one === "string" || one === "number" || one === "integer";
    if (
      typeof prop.loadOptions === "string" &&
      (scalar(type) || (type === "array" && scalar(itemType)))
    ) {
      const loadOptions = prop.loadOptions;
      control = (
        <OptionsField
          id={id}
          meta={{ ...prop, loadOptions }}
          value={current}
          config={config}
          path={[...path, key]}
          multiple={type === "array"}
          numeric={type === "array" ? itemType !== "string" : type !== "string"}
          placeholder={prop.placeholder}
          onChange={(next) => set(key, next)}
        />
      );
    } else if (
      type === "object" &&
      (prop.ui === undefined || prop.ui === "collection") &&
      Object.keys(prop.properties ?? {}).length > 0 &&
      (current === undefined || isRecord(current))
    ) {
      control = (
        <div className="rounded-lg border p-3">
          {nested({
            schema: prop,
            value: isRecord(current) ? current : {},
            onChange: (next) => set(key, Object.keys(next).length > 0 ? next : undefined),
            path: [...path, key],
            allOptions: prop.ui === "collection",
          })}
        </div>
      );
    } else if (
      type === "array" &&
      prop.ui === undefined &&
      prop.items &&
      Object.keys(prop.items.properties ?? {}).length > 0 &&
      (current === undefined || (Array.isArray(current) && current.every(isRecord)))
    ) {
      const items = (Array.isArray(current) ? current : []) as Record<string, unknown>[];
      const itemSchema = prop.items;
      const name = prop.title ?? fieldLabel(key);
      const write = (next: Record<string, unknown>[]) =>
        set(key, next.length > 0 ? next : undefined);
      control = (
        <div className="flex flex-col gap-3">
          {items.map((item, index) => (
            // Items have no id. The index is the key, as in the saved config.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            <div key={index} className="flex flex-col gap-3 rounded-lg border p-3">
              <div className="flex items-center justify-between">
                <span className="font-medium">
                  {name} {index + 1}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${name} ${index + 1}`}
                  onClick={() => write(items.filter((_, i) => i !== index))}
                  className="text-muted-foreground transition-colors hover:text-foreground"
                >
                  <HugeiconsIcon icon={Cancel01Icon} className="size-4" />
                </button>
              </div>
              {nested({
                schema: itemSchema,
                value: item,
                onChange: (next) => write(items.map((old, i) => (i === index ? next : old))),
                path: [...path, key, index],
              })}
            </div>
          ))}
          <Button variant="outline" className="w-fit" onClick={() => write([...items, {}])}>
            <HugeiconsIcon icon={PlusSignIcon} className="size-4" />
            Add {name}
          </Button>
        </div>
      );
    } else if (
      prop.ui === "field-collection" &&
      prop.fieldSpec &&
      (current === undefined || isRecord(current))
    ) {
      control = (
        <FieldCollectionEditor
          spec={prop.fieldSpec}
          value={current}
          root={value}
          onChange={(next) => set(key, next)}
        />
      );
    } else if (prop.ui === "conditions" && (current === undefined || isRecord(current))) {
      control = <ConditionsEditor value={current} onChange={(next) => set(key, next)} />;
    } else if (prop.ui === "filter" && isFlatFilter(current)) {
      control = <FilterEditor value={current} onChange={(next) => set(key, next)} />;
    } else if (prop.ui === "sort" && isSortList(current)) {
      control = <SortEditor value={current} onChange={(next) => set(key, next)} />;
    } else if (prop.ui === "condition" && isCondition(current)) {
      control = <ConditionEditor value={current} onChange={(next) => set(key, next)} />;
    } else if (prop.ui === "timezone" && (current === undefined || typeof current === "string")) {
      control = (
        <TimezoneSelect
          id={id}
          value={typeof current === "string" ? current : ""}
          inheritLabel={`Workflow default (${defaultTimezone})`}
          onChange={(next) => set(key, next)}
        />
      );
    } else if (prop.ui === "cron" && (current === undefined || typeof current === "string")) {
      const tz = value.timezone;
      control = (
        <CronField
          id={id}
          value={typeof current === "string" ? current : ""}
          timezone={(typeof tz === "string" && tz) || defaultTimezone}
          onChange={(next) => set(key, next)}
        />
      );
    } else if (prop.ui === "textarea" && (current === undefined || typeof current === "string")) {
      control = (
        <ExpressionInput
          multiline
          id={id}
          value={typeof current === "string" ? current : ""}
          placeholder={prop.placeholder}
          onChange={(next) => set(key, next)}
        />
      );
    } else if (prop.ui === "expression" && (current === undefined || typeof current === "string")) {
      control = (
        <ExpressionInput
          id={id}
          value={typeof current === "string" ? current : ""}
          placeholder={prop.placeholder}
          onChange={(next) => set(key, next)}
        />
      );
    } else if (type === "array" && prop.items?.enum && Array.isArray(current ?? [])) {
      const picked = Array.isArray(current) ? current.map(String) : [];
      const options = prop.items.enum.map(String);
      const toggle = (name: string) => {
        const next = picked.includes(name) ? picked.filter((p) => p !== name) : [...picked, name];
        set(key, next.length > 0 ? next : undefined);
      };
      control = (
        <DropdownMenu>
          <DropdownMenuTrigger
            id={id}
            className="flex min-h-9 w-full cursor-default flex-wrap items-center gap-1.5 rounded-lg border p-1.5 text-left"
          >
            {picked.map((name) => (
              <span
                key={name}
                className="flex items-center gap-1.5 rounded-md bg-secondary px-2 py-0.5"
              >
                <ItemIconView icon={prop.icons?.[name]} />
                {prop.labels?.[name] ?? name}
                <HugeiconsIcon
                  icon={Cancel01Icon}
                  className="size-3"
                  onClick={(event) => {
                    event.stopPropagation();
                    toggle(name);
                  }}
                />
              </span>
            ))}
            <HugeiconsIcon
              icon={ArrowDown01Icon}
              className="ml-auto size-4 text-muted-foreground"
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-80 w-(--anchor-width) min-w-72">
            {options.map((name) => (
              <DropdownMenuCheckboxItem
                key={name}
                checked={picked.includes(name)}
                closeOnClick={false}
                onCheckedChange={() => toggle(name)}
              >
                <ItemIconView icon={prop.icons?.[name]} />
                <span className="flex flex-col gap-0.5 py-0.5">
                  <span className={prop.hints?.[name] ? "font-medium" : undefined}>
                    {prop.labels?.[name] ?? name}
                  </span>
                  {prop.hints?.[name] && (
                    <span className="font-normal text-muted-foreground">{prop.hints[name]}</span>
                  )}
                </span>
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      );
    } else if (prop.ui === "field-pairs" && (current === undefined || isFieldPairs(current))) {
      control = (
        <FieldPairsEditor
          value={current}
          differentNames={Boolean(value.differentNames)}
          onChange={(next) => set(key, next)}
        />
      );
    } else if (type === "array" && prop.items?.type === "string") {
      control = (
        <ListEditor
          value={current}
          placeholder={prop.title ?? fieldLabel(key)}
          addLabel={`Add ${prop.title ?? fieldLabel(key)}`}
          onChange={(next) => set(key, next)}
        />
      );
    } else if (
      (prop.ui === "fields" || type === "object") &&
      (current === undefined || isRecord(current))
    ) {
      // Text values only (headers) get plain rows. Other objects get a type for each value.
      const textOnly =
        typeof prop.additionalProperties === "object" &&
        prop.additionalProperties.type === "string";
      control = (
        <FieldsEditor value={current} typed={!textOnly} onChange={(next) => set(key, next)} />
      );
    } else if (prop.enum) {
      const label = (option: unknown) => prop.labels?.[String(option)] ?? String(option);
      const read = (other: string) => value[other] ?? properties[other]?.default;
      // An option with a rule shows when the rule holds. The chosen value always shows.
      const options = prop.enum.filter((option) => {
        const rule = prop.optionRules?.[String(option)];
        return !rule || option === current || isVisible(rule, read);
      });
      control = (
        <Select
          value={String(current ?? prop.default ?? "")}
          items={options.map((option) => ({ value: String(option), label: label(option) }))}
          onValueChange={(v) => set(key, v)}
        >
          <SelectTrigger id={id}>
            <SelectValue>
              {(picked: string | null) =>
                options.some((option) => String(option) === picked) && (
                  <>
                    <ItemIconView icon={prop.icons?.[String(picked)]} />
                    {label(picked)}
                  </>
                )
              }
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={String(option)} value={String(option)}>
                <ItemIconView icon={prop.icons?.[String(option)]} />
                <span className="flex flex-col gap-0.5 py-0.5">
                  <span className={prop.hints?.[String(option)] ? "font-medium" : undefined}>
                    {label(option)}
                  </span>
                  {prop.hints?.[String(option)] && (
                    <span className="font-normal text-muted-foreground">
                      {prop.hints[String(option)]}
                    </span>
                  )}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    } else if (type === "boolean" && typeof current !== "string") {
      control = (
        // Field makes each child full width. The wrapper takes that, and the switch keeps its size.
        <div>
          <Switch
            id={id}
            checked={Boolean(current ?? prop.default ?? false)}
            onCheckedChange={(checked) => set(key, checked)}
          />
        </div>
      );
    } else if (type === "string" && prop.ui === "table") {
      control = (
        <TablePicker
          id={id}
          value={typeof current === "string" ? current : ""}
          tables={tables}
          onChange={(next) => {
            // Fill the row fields with the columns of the new table.
            const copy = { ...value, [key]: next };
            const before = findTable(value[key]);
            const after = findTable(next);
            if (after) {
              for (const [name, other] of Object.entries(properties)) {
                if (other.prefill !== "columns") continue;
                const row = prefillRow(copy[name], before?.columns ?? [], after.columns);
                if (row) copy[name] = row;
              }
            }
            onChange(copy);
          }}
        />
      );
    } else if (type === "string" && prop.ui === "table-column") {
      control = (
        <ColumnPicker
          id={id}
          value={
            typeof current === "string"
              ? current
              : typeof prop.default === "string"
                ? prop.default
                : ""
          }
          options={columnOptions(
            findTable(value.table)?.columns ?? [],
            prop.columns ?? "all",
            prop.idOption ?? false,
          )}
          onChange={(next) => set(key, next)}
        />
      );
    } else if (type === "string" && prop.ui === "workflow") {
      control = (
        <WorkflowPicker
          id={id}
          value={typeof current === "string" ? current : ""}
          workflows={workflows}
          onChange={(next) => set(key, next)}
        />
      );
    } else if (type === "string" && prop.ui === "code") {
      control = (
        <CodeEditor
          id={id}
          value={typeof current === "string" ? current : ""}
          onChange={(next) => set(key, next)}
        />
      );
    } else if (type === "string") {
      control = (
        <ExpressionInput
          id={id}
          placeholder={prop.placeholder}
          value={typeof current === "string" ? current : ""}
          onChange={(next) => set(key, next)}
        />
      );
    } else if (type === "number" || type === "integer") {
      control = (
        <Input
          id={id}
          value={current === undefined ? "" : String(current)}
          placeholder={prop.default === undefined ? undefined : String(prop.default)}
          onChange={(event) => {
            const raw = event.target.value;
            set(key, raw.trim() !== "" && !Number.isNaN(Number(raw)) ? Number(raw) : raw);
          }}
        />
      );
    } else {
      control = <AnyField value={current} onChange={(next) => set(key, next)} />;
    }
    return (
      <Field key={key}>
        <div className="flex items-center justify-between">
          <FieldLabel htmlFor={id}>
            {/* One span, so the label gap does not split the name and the mark. */}
            <span>
              {prop.title ?? fieldLabel(key)}
              {needed(key, prop) && (
                <>
                  <span aria-hidden="true" className="ml-0.5 text-destructive">
                    *
                  </span>
                  <span className="sr-only"> {m.field_required()}</span>
                </>
              )}
            </span>
          </FieldLabel>
          {onRemove && (
            <button
              type="button"
              aria-label={`Remove ${prop.title ?? fieldLabel(key)}`}
              onClick={onRemove}
              className="text-muted-foreground transition-colors hover:text-foreground"
            >
              <HugeiconsIcon icon={Cancel01Icon} className="size-4" />
            </button>
          )}
        </div>
        {control}
        {prop.description && (
          <span className="text-muted-foreground text-xs">{prop.description}</span>
        )}
      </Field>
    );
  };

  const entries = Object.entries(properties).filter(
    ([, prop]) => prop.ui !== "hidden" && visible(prop),
  );
  const main = entries.filter(([, prop]) => !isOption(prop));
  const optionEntries = entries.filter(([, prop]) => isOption(prop));
  const isActive = ([key]: [string, JsonSchema]) => value[key] !== undefined || added.includes(key);
  const active = optionEntries.filter(isActive);
  const available = optionEntries.filter((entry) => !isActive(entry));

  return (
    <div className="flex flex-col gap-5">
      {main.map(([key, prop]) => (
        <Fragment key={key}>
          {field(key, prop)}
          {after?.[key]}
        </Fragment>
      ))}
      {optionEntries.length > 0 && (
        <div className={cn("flex flex-col gap-5", main.length > 0 && "border-t pt-5")}>
          {!allOptions && <span className="font-medium">{m.row_options()}</span>}
          {active.map(([key, prop]) =>
            field(key, prop, () => {
              setAdded((keys) => keys.filter((k) => k !== key));
              set(key, undefined);
            }),
          )}
          {available.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" className="w-fit" />}>
                <HugeiconsIcon icon={PlusSignIcon} className="size-4" />
                {allOptions ? m.row_add_field() : m.row_add_option()}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {available.map(([key, prop]) => (
                  <DropdownMenuItem
                    key={key}
                    onClick={() => {
                      setAdded((keys) => [...keys, key]);
                      // A switch or a number starts with a value. A text starts empty.
                      const type = typeOf(prop);
                      if (type === "boolean") set(key, true);
                    }}
                  >
                    {prop.title ?? fieldLabel(key)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}
    </div>
  );
}
