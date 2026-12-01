// SPDX-License-Identifier: AGPL-3.0-only

import { ArrowExpand01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { credentialRefsUsed, previewScope, resolveTemplate } from "@zerodot/engine";
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  Textarea,
} from "@zerodot/ui";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { DATETIME_HELPERS, helpersFor } from "../lib/expression-helpers";
import { m, msg } from "../lib/i18n";

export type VariableHint = { key: string; preview: string };

/** The project variables. The fields use them to suggest names after "$vars.". */
export const VariablesContext = createContext<VariableHint[]>([]);

export type CredentialHint = { name: string; type: string; fields: string[] };

/** The project credentials, names and field names only. The fields suggest `$credentials[...]`. */
export const CredentialsContext = createContext<CredentialHint[]>([]);

/** Names of the nodes that wait for a callback. The fields suggest them after `$resumeUrl["`. */
export const ResumeNamesContext = createContext<string[]>([]);

/** The node names of the workflow. The fields suggest `$node["Name"].data` for them. */
export const NodeNamesContext = createContext<string[]>([]);

/** Known output data by node name. The fields suggest its keys after ".data.". */
export const NodeOutputsContext = createContext<Record<string, unknown>>({});

/** The data of the previous node. The fields suggest its keys after "$input.". */
export const InputDataContext = createContext<unknown>(undefined);
/** True in the form of a node that runs as a tool: a field can let the model fill it. */
export const FromAIContext = createContext(false);
/** True where the fields only show values, as on a run page. */
export const ReadOnlyContext = createContext(false);

type Suggestion = { label: string; insert: string; hint: string };

const ROOTS: Suggestion[] = [
  { label: "$input", insert: "$input", hint: "expr_hint_output_previous" },
  { label: "$vars.", insert: "$vars.", hint: "expr_hint_project_variable" },
  { label: "$credentials[", insert: '$credentials["', hint: "expr_hint_credential_field" },
  { label: "$json", insert: "$json", hint: "expr_m_hint_current_item" },
  { label: "$now", insert: "$now", hint: "expr_m_hint_now" },
  { label: "$today", insert: "$today", hint: "expr_m_hint_today" },
  { label: "$workflow.name", insert: "$workflow.name", hint: "expr_m_hint_workflow_name" },
  { label: "$execution.mode", insert: "$execution.mode", hint: "expr_m_hint_execution_mode" },
  { label: "$itemIndex", insert: "$itemIndex", hint: "expr_m_hint_item_index" },
  { label: "$runIndex", insert: "$runIndex", hint: "expr_m_hint_run_index" },
  { label: "$run.id", insert: "$run.id", hint: "expr_hint_run_id" },
  { label: "$run.startedAt", insert: "$run.startedAt", hint: "expr_hint_run_started" },
  { label: "$resumeUrl[", insert: '$resumeUrl["', hint: "expr_hint_resume_address" },
];

function previewCredentials(text: string): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const { name, field } of credentialRefsUsed(text).refs) {
    out[name] = { ...out[name], [field]: "••••••" };
  }
  return out;
}

type Props = {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  className?: string;
  placeholder?: string;
  /** Show the button that opens a large editor. Off inside that editor. */
  expandable?: boolean;
};

const TRIGGER = /\$vars\.([A-Za-z0-9_]*)$/;
const CREDENTIAL_NAME = /\$credentials\[\s*"([^"]*)$/;
const CREDENTIAL_FIELD = /\$credentials\[\s*"([^"]+)"\]\.([A-Za-z0-9_-]*)$/;
const RESUME_NAME = /\$resumeUrl\[\s*"([^"]*)$/;
const PATH =
  /(\$input|\$node\[("(?:[^"\\]|\\.)*")\]\.data)((?:\.[A-Za-z0-9_]+)*)\.([A-Za-z0-9_]*)$/;
const ROOT = /\$([A-Za-z0-9_]*)$/;
/** `$now.` and `$today.`: a date. */
const DATE_PATH = /\$(?:now|today)\.([A-Za-z0-9_]*)$/;
/** Walk a dotted path into a value. Return the object keys found there. */
function keysAt(data: unknown, path: string[]): string[] {
  let current = data;
  for (const part of path) {
    if (typeof current !== "object" || current === null) return [];
    current = (current as Record<string, unknown>)[part];
  }
  if (typeof current !== "object" || current === null || Array.isArray(current)) return [];
  return Object.keys(current);
}

const previewOf = (value: unknown) => {
  const text = typeof value === "string" ? JSON.stringify(value) : (JSON.stringify(value) ?? "");
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
};

/** True when the caret is inside an unclosed "{{". */
const insideExpression = (before: string) => before.lastIndexOf("{{") > before.lastIndexOf("}}");

/** A text field. After you type $vars. it lists the variable names, with their values. */
/** The config key of a field id, for example "text" for "field-text". */
const fieldKey = (id: string) =>
  id
    .replace(/^field-/, "")
    .replace(/[^A-Za-z0-9_]+/g, "_")
    // A $fromAI key has 64 characters at most.
    .slice(0, 64) || "value";

export function ExpressionInput({
  id,
  value,
  onChange,
  multiline,
  className,
  placeholder,
  expandable = true,
}: Props) {
  const variables = useContext(VariablesContext);
  const credentials = useContext(CredentialsContext);
  const resumeNames = useContext(ResumeNamesContext);
  const nodeNames = useContext(NodeNamesContext);
  const outputs = useContext(NodeOutputsContext);
  const inputData = useContext(InputDataContext);
  const fromAI = useContext(FromAIContext);
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [caret, setCaret] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(0);
  const [focused, setFocused] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // Show where a dragged key can land. Only a drag that carries text counts.
  const [dragging, setDragging] = useState(false);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const start = (event: DragEvent) =>
      setDragging(event.dataTransfer?.types.includes("text/plain") ?? false);
    const end = () => {
      setDragging(false);
      setOver(false);
    };
    document.addEventListener("dragstart", start);
    document.addEventListener("dragend", end);
    document.addEventListener("drop", end);
    return () => {
      document.removeEventListener("dragstart", start);
      document.removeEventListener("dragend", end);
      document.removeEventListener("drop", end);
    };
  }, []);

  const before = value.slice(0, caret);
  const varPrefix = TRIGGER.exec(before)?.[1];
  const rootPrefix = ROOT.exec(before)?.[0];
  const path = PATH.exec(before);
  const datePath = DATE_PATH.exec(before);
  const resumeName = RESUME_NAME.exec(before);
  const credentialName = CREDENTIAL_NAME.exec(before);
  const credentialField = CREDENTIAL_FIELD.exec(before);
  let matches: Suggestion[] = [];
  let typed = "";
  if (!dismissed && insideExpression(before)) {
    if (datePath) {
      const partial = datePath[1] ?? "";
      typed = partial;
      matches = DATETIME_HELPERS.filter((h) => h.label.startsWith(partial) && h.label !== partial);
    } else if (path) {
      const [, , quoted, steps = "", partial = ""] = path;
      let data: unknown = inputData;
      if (quoted !== undefined) {
        try {
          data = outputs[JSON.parse(quoted) as string];
        } catch {
          data = undefined;
        }
      }
      const parts = steps.split(".").filter(Boolean);
      let target = data;
      for (const part of parts) {
        target =
          typeof target === "object" && target !== null
            ? (target as Record<string, unknown>)[part]
            : undefined;
      }
      typed = partial;
      const keys = keysAt(data, parts)
        .filter((key) => key.startsWith(partial) && key !== partial)
        .map((key) => ({
          label: key,
          insert: key,
          hint: previewOf((target as Record<string, unknown>)[key]),
        }));
      // After the keys, the helpers for the value: .toString(), .toNumber() and so on.
      // Not for the bare "$input." or ".data.", where only the keys make sense.
      const helpers =
        parts.length > 0
          ? helpersFor(target).filter((h) => h.label.startsWith(partial) && h.label !== partial)
          : [];
      matches = [...keys, ...helpers];
    } else if (credentialField) {
      const [, name = "", partial = ""] = credentialField;
      typed = partial;
      matches = (credentials.find((c) => c.name === name)?.fields ?? [])
        .filter((field) => field.startsWith(partial) && field !== partial)
        .map((field) => ({ label: field, insert: field, hint: "expr_hint_field_hidden" }));
    } else if (resumeName) {
      const partial = resumeName[1] ?? "";
      typed = partial;
      matches = resumeNames
        .filter((name) => name.startsWith(partial) && !name.includes('"'))
        .map((name) => ({
          label: name,
          insert: `${name}"]`,
          hint: "expr_hint_resume_address_short",
        }));
    } else if (credentialName) {
      const partial = credentialName[1] ?? "";
      typed = partial;
      // Accept a name: close the quote and the bracket, then the field list opens.
      matches = credentials
        .filter((c) => c.name.startsWith(partial) && !c.name.includes('"'))
        .map((c) => ({ label: c.name, insert: `${c.name}"].`, hint: c.type }));
    } else if (varPrefix !== undefined) {
      typed = varPrefix;
      matches = variables
        .filter((v) => v.key.startsWith(varPrefix) && v.key !== varPrefix)
        .map((v) => ({ label: v.key, insert: v.key, hint: v.preview }));
    } else if (rootPrefix !== undefined) {
      typed = rootPrefix;
      matches = [
        ...ROOTS,
        ...nodeNames.map((name) => ({
          label: `$node[${JSON.stringify(name)}].data`,
          insert: `$node[${JSON.stringify(name)}].data`,
          hint: "expr_hint_output_that_node",
        })),
      ].filter((s) => s.label.startsWith(rootPrefix) && s.label !== rootPrefix);
    }
  }

  function insert(text: string) {
    const start = before.length - typed.length;
    const next = `${value.slice(0, start)}${text}${value.slice(caret)}`;
    const position = start + text.length;
    onChange(next);
    setCaret(position);
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(position, position);
    });
  }

  const shared = {
    id,
    value,
    placeholder,
    ref,
    className,
    onChange: (event: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => {
      setDismissed(false);
      setActive(0);
      const text = event.target.value;
      const position = event.target.selectionStart ?? text.length;
      // Typing "{{" opens an expression. Close it and put the caret inside.
      if (text.length > value.length && text.slice(0, position).endsWith("{{")) {
        const after = text.slice(position);
        if (!after.startsWith("}}")) {
          const inside = position + 1;
          onChange(`${text.slice(0, position)}  }}${after}`);
          setCaret(inside);
          requestAnimationFrame(() => ref.current?.setSelectionRange(inside, inside));
          return;
        }
      }
      setCaret(position);
      onChange(text);
    },
    onSelect: (event: React.SyntheticEvent<HTMLInputElement & HTMLTextAreaElement>) =>
      setCaret(event.currentTarget.selectionStart ?? 0),
    // Put a dragged key at the drop caret. Inside {{ }} it goes in as a bare path.
    onDrop: (event: React.DragEvent<HTMLInputElement & HTMLTextAreaElement>) => {
      const dropped = event.dataTransfer.getData("text/plain");
      if (!dropped) return;
      event.preventDefault();
      setOver(false);
      const position = Math.min(event.currentTarget.selectionStart ?? caret, value.length);
      const bare = /^\{\{\s*([\s\S]*?)\s*\}\}$/.exec(dropped)?.[1];
      const text =
        bare !== undefined && insideExpression(value.slice(0, position)) ? bare : dropped;
      const next = `${value.slice(0, position)}${text}${value.slice(position)}`;
      const end = position + text.length;
      onChange(next);
      setCaret(end);
      requestAnimationFrame(() => {
        ref.current?.focus();
        ref.current?.setSelectionRange(end, end);
      });
    },
    onFocus: () => setFocused(true),
    onBlur: () => {
      setFocused(false);
      setTimeout(() => setDismissed(true), 120);
    },
    onKeyDown: (event: React.KeyboardEvent) => {
      if (matches.length === 0) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActive((i) => (i + 1) % matches.length);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActive((i) => (i - 1 + matches.length) % matches.length);
      } else if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        insert(matches[active]?.insert ?? "");
      } else if (event.key === "Escape") {
        event.stopPropagation();
        setDismissed(true);
      }
    },
  };

  // A value with {{ is an expression. Show the fx cell and the green {{ }} parts.
  // The field text is clear. A copy of the text with colors sits behind it.
  const expression = value.includes("{{");
  const field = {
    ...shared,
    className: cn(
      expandable && "pr-8",
      expression && "relative bg-transparent pl-12 font-mono text-transparent caret-foreground",
      expression && multiline && "pl-12",
      shared.className,
    ),
  };
  const parts = value.split(/(\{\{[\s\S]*?\}\})/);

  const open =
    matches.length > 0 ||
    (!dismissed && insideExpression(before) && varPrefix !== undefined && variables.length === 0);

  // A transformed parent, such as a dialog, is the origin of "fixed". Measure that origin.
  useLayoutEffect(() => {
    const el = list.current;
    const anchor = wrapper.current?.getBoundingClientRect();
    if (!open || !el || !anchor) return;
    el.style.top = "0px";
    el.style.left = "0px";
    const origin = el.getBoundingClientRect();
    el.style.top = `${anchor.bottom - origin.top + 4}px`;
    el.style.left = `${anchor.left - origin.left}px`;
    el.style.width = `${anchor.width}px`;
  });

  let result: { ok: true; text: string } | { ok: false; text: string } | undefined;
  if (expression && focused) {
    try {
      if (credentialRefsUsed(value).invalid) {
        throw new Error('Write a credential field as $credentials["name"].field');
      }
      const resolved = resolveTemplate(
        value,
        previewScope({
          input: inputData,
          variables: Object.fromEntries(variables.map((v) => [v.key, v.preview])),
          outputs,
          extra: {
            // The browser never gets a real credential value.
            $credentials: previewCredentials(value),
          },
        }),
        // A short limit, so a slow expression cannot freeze the editor.
        { deadlineMs: 200 },
      );
      const text =
        typeof resolved === "string" ? resolved : (JSON.stringify(resolved) ?? "undefined");
      result = { ok: true, text: text.length > 300 ? `${text.slice(0, 300)}…` : text };
    } catch (error) {
      result = { ok: false, text: error instanceof Error ? error.message : m.expr_invalid() };
    }
  }

  return (
    <div ref={wrapper}>
      {expandable && (
        <Dialog open={expanded} onOpenChange={setExpanded}>
          <DialogContent size="lg" className="sm:max-w-4xl">
            <DialogHeader>
              <DialogTitle>{m.expr_edit_text()}</DialogTitle>
            </DialogHeader>
            <ExpressionInput
              multiline
              expandable={false}
              value={value}
              onChange={onChange}
              placeholder={placeholder}
              className="max-h-[70vh] min-h-[50vh] overflow-auto"
            />
          </DialogContent>
        </Dialog>
      )}
      {/* The fx cell and the colored copy cover this box only, not the result card below. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: mouse drag has no keyboard form */}
      <div
        className="group/expr relative"
        onDragEnter={() => setOver(true)}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
        }}
      >
        {dragging && (
          <div
            aria-hidden
            className={cn(
              "pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-md border border-dashed text-xs transition-colors duration-150",
              over
                ? "border-green-600 bg-green-100/80 text-green-700 dark:bg-green-500/20 dark:text-green-400"
                : "border-green-500/60 bg-green-50/60 text-transparent dark:bg-green-500/10",
            )}
          >
            Drop here
          </div>
        )}
        {expression && (
          <>
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 left-0 z-10 flex w-9 items-center justify-center rounded-l-md border-r bg-secondary font-mono text-muted-foreground text-xs italic"
            >
              fx
            </span>
            <div
              aria-hidden
              className={cn(
                "pointer-events-none absolute inset-0 overflow-hidden font-mono font-normal text-base tracking-normal text-secondary-foreground",
                multiline
                  ? "whitespace-pre-wrap break-words py-2.5 pl-12 leading-lg"
                  : "flex items-center whitespace-pre py-2 pl-12 leading-base",
                expandable ? "pr-8" : multiline ? "pr-3" : "pr-2.5",
              )}
            >
              <span>
                {parts.map((part, index) =>
                  part.startsWith("{{") ? (
                    <span
                      // biome-ignore lint/suspicious/noArrayIndexKey: parts have no id
                      key={index}
                      className="rounded-sm bg-green-100 text-green-700 dark:bg-green-500/20 dark:text-green-400"
                    >
                      {part}
                    </span>
                  ) : (
                    // biome-ignore lint/suspicious/noArrayIndexKey: parts have no id
                    <span key={index}>{part}</span>
                  ),
                )}
              </span>
            </div>
          </>
        )}
        {multiline ? (
          <Textarea
            {...field}
            rows={3}
            spellCheck={false}
            className={cn("font-mono", field.className)}
          />
        ) : (
          <Input {...field} />
        )}
        {fromAI && id && !value.includes("$fromAI") && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            title={m.expr_let_model_fill()}
            onClick={() => onChange(`{{ $fromAI("${fieldKey(id)}", "") }}`)}
            className={cn(
              "absolute z-20 h-4 px-1 text-2xs text-muted-foreground opacity-0 transition-opacity duration-150 focus-visible:opacity-100 group-focus-within/expr:opacity-100 group-hover/expr:opacity-100",
              expandable ? "right-7" : "right-1.5",
              multiline ? "bottom-1.5" : "top-1/2 -translate-y-1/2",
            )}
          >
            AI
          </Button>
        )}
        {expandable && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={m.expr_open_large_editor()}
            onClick={() => setExpanded(true)}
            className={cn(
              "absolute right-1.5 z-20 size-4 opacity-0 transition-opacity duration-150 focus-visible:opacity-100 group-focus-within/expr:opacity-100 group-hover/expr:opacity-100",
              multiline ? "bottom-1.5" : "top-1/2 -translate-y-1/2",
            )}
          >
            <HugeiconsIcon icon={ArrowExpand01Icon} className="size-2.5" />
          </Button>
        )}
      </div>
      {result && !open && (
        <div className="mt-1 rounded-lg border bg-popover shadow-md">
          <div className="flex flex-col gap-1.5 p-3">
            <span className="font-medium">{m.expr_result()}</span>
            <span
              className={cn(
                "w-fit max-w-full break-all rounded-sm px-1 font-mono text-xs",
                result.ok
                  ? "bg-green-100 text-green-700 dark:bg-green-500/20 dark:text-green-400"
                  : "bg-error text-destructive",
              )}
            >
              {result.text}
            </span>
          </div>
          <p className="border-t px-3 py-2 text-muted-foreground">
            <span className="font-medium text-foreground">{m.expr_tip()}</span>{" "}
            {m.expr_tip_expression_before()}{" "}
            <code className="rounded-sm bg-secondary px-1 font-mono text-xs">{"{{ }}"}</code>{" "}
            {m.expr_tip_expression_after()}
          </p>
        </div>
      )}
      {open && (
        <ul
          aria-label={m.expr_suggestions()}
          // Fixed, so the overflow of a parent row does not clip the list.
          ref={list}
          className="fixed z-50 max-h-48 overflow-auto rounded-md border bg-popover p-1 shadow-md"
        >
          {matches.length === 0 && (
            <li className="px-2 py-1 text-muted-foreground">{m.expr_no_variables()}</li>
          )}
          {matches.map((variable, index) => (
            <li key={variable.label}>
              <button
                type="button"
                aria-current={index === active}
                onMouseDown={(event) => {
                  event.preventDefault();
                  insert(variable.insert);
                }}
                className={cn(
                  "flex w-full items-center justify-between gap-3 rounded-sm px-2 py-1 text-left",
                  index === active && "bg-accent",
                )}
              >
                <span className="font-mono">{variable.label}</span>
                <span className="truncate font-mono text-muted-foreground text-xs">
                  {msg(variable.hint)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
