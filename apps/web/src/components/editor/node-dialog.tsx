// SPDX-License-Identifier: AGPL-3.0-only

import {
  Alert02Icon,
  ArrowDown01Icon,
  Cancel01Icon,
  CircleCheckIcon,
  Copy01Icon,
  FlashIcon,
  InfoIcon,
  Loading03Icon,
  Login03Icon,
  Logout03Icon,
  PencilEdit02Icon,
  PinIcon,
  PlayIcon,
  PlusSignIcon,
  TextIcon,
  ThirdBracketIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  type ShowRules,
  suppliesOf,
  toolDescription,
  visibleCredentialTypes,
} from "@zerodot/engine";
import { credentialTypeCatalog } from "@zerodot/nodes";
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldLabel,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  Switch,
  Textarea,
  Tooltip,
  toast,
  useIsMobile,
} from "@zerodot/ui";
import {
  type CSSProperties,
  memo,
  type ReactNode,
  startTransition,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { catalogByType, type ZerodotFlowNode } from "../../lib/flow";
import { m } from "../../lib/i18n";
import { loadNodeOptionsFn } from "../../server/settings-fns";
import { CredentialDialog, type SavedCredential } from "../credential-dialog";
import { ExpressionInput, FromAIContext, ReadOnlyContext } from "../expression-input";
import { openFeedback } from "../feedback-widget";
import { McpToolFields } from "../mcp-tool-fields";
import { NodeIcon } from "../node-icon";
import { OptionsLoadContext } from "../options-field";
import { OutputView } from "../output-view";
import { SchemaForm, type TableHint, type WorkflowHint } from "../schema-form";
import { CurlImport, CurlImportButton } from "./curl-import";

export type NodeIO = {
  input?: unknown;
  output?: unknown;
  port?: string | null;
  error?: { message: string; path?: string };
  /** What a Code node logged. A run page has it. */
  logs?: { level: string; message: string }[];
  /** When the node started running (ms since epoch). */
  startedAt?: number;
  /** How long the node took to run (ms). */
  executionTimeMs?: number;
};

type GraphNode = ZerodotFlowNode["data"]["graphNode"];

function EmptyState({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-muted-foreground">
      {icon}
      <p className="font-medium text-foreground">{title}</p>
      {children}
    </div>
  );
}

/** A wire that points at an empty input handle. */
function NoInputArt() {
  return (
    <svg width="120" height="64" viewBox="0 0 120 64" fill="none" aria-hidden="true">
      <path
        d="M60 8h-6a8 8 0 0 0-8 8v32a8 8 0 0 0 8 8h6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        opacity="0.4"
      />
      <circle cx="46" cy="32" r="5" fill="currentColor" opacity="0.7" />
      <path
        d="M4 34l26-3m0 0-6-4m6 4-5 5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.4"
      />
    </svg>
  );
}

function Pane({
  title,
  className,
  style,
  children,
  footer,
}: {
  title: ReactNode;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section className={cn("flex min-h-0 flex-col gap-3 p-4", className)} style={style}>
      <h3 className="flex items-center gap-2 font-medium text-muted-foreground uppercase tracking-wide">{title}</h3>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      {footer && <div className="mt-auto shrink-0 pt-2">{footer}</div>}
    </section>
  );
}

/** A quiet link that opens the feedback panel with details of this pane. */
function ReportIssue({
  details,
  onOpen,
}: {
  details: Record<string, string | number | boolean>;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="rounded-sm text-[11px] text-muted-foreground/70 underline-offset-4 hover:text-muted-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => {
        // The modal dialog blocks the widget. Close it first, let it finish, then open the panel.
        // An open panel closes on a click or focus change outside it, so it must not open early.
        onOpen();
        window.setTimeout(() => openFeedback(details), 300);
      }}
    >
      Something broken?
    </button>
  );
}

/** Formats a timestamp as "2 Dec at 16:45:02". */
function formatStartTime(ms: number): string {
  const date = new Date(ms);
  const day = date.getDate();
  const month = date.toLocaleString("en", { month: "short" });
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const seconds = String(date.getSeconds()).padStart(2, "0");
  return `${day} ${month} at ${hours}:${minutes}:${seconds}`;
}

/** A status indicator next to the Output title: check/cross icon and info tooltip. */
function OutputStatus({
  hasError,
  startedAt,
  executionTimeMs,
}: {
  hasError: boolean;
  startedAt?: number;
  executionTimeMs?: number;
}) {
  const label = hasError ? "Execution failed" : "Executed successfully";
  const tooltipLines = [label];
  if (startedAt !== undefined) {
    tooltipLines.push(`Start Time: ${formatStartTime(startedAt)}`);
  }
  if (executionTimeMs !== undefined) {
    tooltipLines.push(`Execution Time: ${executionTimeMs} ms`);
  }
  const tooltipText = tooltipLines.join("\n");

  return (
    <span className="flex items-center gap-1 normal-case">
      {hasError ? (
        <HugeiconsIcon
          icon={Cancel01Icon}
          className="size-4 text-destructive"
          aria-label="Failed"
        />
      ) : (
        <HugeiconsIcon
          icon={CircleCheckIcon}
          className="size-4 text-green-600 dark:text-green-500"
          aria-label="Success"
        />
      )}
      <Tooltip
        label={
          <span className="flex flex-col items-start gap-0.5 whitespace-pre text-left">
            {tooltipLines.map((line, i) => (
              <span key={i}>{line}</span>
            ))}
          </span>
        }
      >
        <HugeiconsIcon
          icon={InfoIcon}
          className="size-3.5 text-muted-foreground/70 hover:text-muted-foreground cursor-help"
          aria-label={tooltipText}
        />
      </Tooltip>
    </span>
  );
}

const MIN_PANE = 220;

/** Shows its children after the dialog paints, in a transition. The dialog opens without a wait. */
function AfterPaint({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => startTransition(() => setReady(true)));
    return () => cancelAnimationFrame(frame);
  }, []);
  return ready ? children : null;
}

/** A drag handle between two panes. It reports the drag distance in pixels. */
function ResizeHandle({ label, onDrag }: { label: string; onDrag: (deltaX: number) => void }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a drag handle, not a thematic break
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      className="group relative z-10 w-px shrink-0 cursor-col-resize touch-none bg-border max-md:hidden"
      onPointerDown={(event) => {
        event.preventDefault();
        let lastX = event.clientX;
        const move = (e: PointerEvent) => {
          onDrag(e.clientX - lastX);
          lastX = e.clientX;
        };
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          document.body.style.userSelect = "";
        };
        document.body.style.userSelect = "none";
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      }}
    >
      <span className="absolute inset-y-0 -left-1.5 w-3 transition-colors group-hover:bg-primary/20 group-active:bg-primary/30" />
    </div>
  );
}

function MockEditor({
  onSave,
  onCancel,
}: {
  onSave: (data: unknown) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState("{\n  \n}");
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <Textarea
        aria-label={m.editor_mock_data()}
        value={text}
        spellCheck={false}
        className="min-h-0 flex-1 font-mono"
        onChange={(event) => setText(event.target.value)}
      />
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          onClick={() => {
            try {
              onSave(JSON.parse(text));
            } catch {
              setError("This is not valid JSON");
            }
          }}
        >
          Pin mock data
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function ToggleRow({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-3">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

function Settings({
  node,
  onChange,
}: {
  node: GraphNode;
  onChange: (update: (n: GraphNode) => GraphNode) => void;
}) {
  const retry = node.retry;
  return (
    <div className="flex flex-col gap-4">
      <ToggleRow
        id="always-output"
        label={m.editor_always_output_data()}
        checked={node.alwaysOutputData === true}
        onChange={(alwaysOutputData) => onChange((n) => ({ ...n, alwaysOutputData }))}
      />
      <ToggleRow
        id="execute-once"
        label={m.editor_execute_once()}
        checked={node.executeOnce === true}
        onChange={(executeOnce) => onChange((n) => ({ ...n, executeOnce }))}
      />
      <ToggleRow
        id="retry-on-fail"
        label={m.editor_retry_on_fail()}
        checked={retry !== undefined}
        onChange={(on) =>
          onChange((n) => ({ ...n, retry: on ? { max: 3, backoffMs: 1000 } : undefined }))
        }
      />
      {retry && (
        <>
          <Field>
            <FieldLabel htmlFor="retry-max">{m.editor_max_tries()}</FieldLabel>
            <Input
              id="retry-max"
              inputMode="numeric"
              value={String(retry.max)}
              onChange={(event) => {
                const max = Math.min(10, Math.max(1, Math.floor(Number(event.target.value) || 1)));
                onChange((n) => (n.retry ? { ...n, retry: { ...n.retry, max } } : n));
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="retry-backoff">{m.editor_wait_between_tries()}</FieldLabel>
            <Input
              id="retry-backoff"
              inputMode="numeric"
              value={String(retry.backoffMs)}
              onChange={(event) => {
                const backoffMs = Math.min(
                  60_000,
                  Math.max(0, Math.floor(Number(event.target.value) || 0)),
                );
                onChange((n) => (n.retry ? { ...n, retry: { ...n.retry, backoffMs } } : n));
              }}
            />
          </Field>
        </>
      )}
      <Field>
        <FieldLabel htmlFor="on-error">{m.editor_on_error()}</FieldLabel>
        <Select
          value={node.onError}
          items={[
            { value: "fail", label: m.editor_stop_run() },
            { value: "continue", label: m.editor_continue_with_error() },
          ]}
          onValueChange={(value) =>
            onChange((n) => ({ ...n, onError: value === "continue" ? "continue" : "fail" }))
          }
        >
          <SelectTrigger id="on-error">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="fail">{m.editor_stop_run()}</SelectItem>
            <SelectItem value="continue">{m.editor_continue_with_error()}</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field>
        <FieldLabel htmlFor="node-notes">{m.editor_notes()}</FieldLabel>
        <Textarea
          id="node-notes"
          rows={5}
          value={node.notes ?? ""}
          onChange={(event) => onChange((n) => ({ ...n, notes: event.target.value }))}
        />
      </Field>
      <ToggleRow
        id="notes-in-flow"
        label={m.editor_display_note()}
        checked={node.notesInFlow === true}
        onChange={(notesInFlow) => onChange((n) => ({ ...n, notesInFlow }))}
      />
    </div>
  );
}

/** Copies a URL. A toast tells the result, and the icon shows a tick for a short time. */
function CopyUrlButton({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  const tick = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(tick.current), []);
  const copy = async () => {
    try {
      if (!navigator.clipboard) throw new Error("Clipboard is not available");
      await navigator.clipboard.writeText(url);
    } catch {
      toast.error(m.output_copy_failed());
      return;
    }
    toast.success(m.common_copied());
    setCopied(true);
    clearTimeout(tick.current);
    tick.current = setTimeout(() => setCopied(false), 1500);
  };
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={m.common_copy()}
      title={m.common_copy()}
      className="-my-1 shrink-0"
      onClick={() => void copy()}
    >
      <HugeiconsIcon icon={copied ? Tick02Icon : Copy01Icon} className="size-3.5" />
    </Button>
  );
}

/** The two URLs of a webhook trigger. Same token. The test URL needs no publish. */
function WebhookUrls({
  testUrl,
  productionUrl,
  method,
}: {
  testUrl: string;
  productionUrl: string | null;
  method: string;
}) {
  const [open, setOpen] = useState(true);
  const [which, setWhich] = useState<"test" | "production">("test");
  // The URL ends the same before and after a publish: the path, or the token.
  const url = which === "test" ? testUrl : testUrl.replace("/hooks-test/", "/hooks/");
  return (
    <section className="flex flex-col gap-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 font-medium text-primary"
      >
        <HugeiconsIcon
          icon={ArrowDown01Icon}
          className={cn("size-4 transition-transform", !open && "-rotate-90")}
        />
        Webhook URLs
      </button>
      {open && (
        <div className="flex flex-col gap-3 border-b pb-4 pl-6">
          <div className="flex w-fit gap-0.5 rounded-md bg-muted p-0.5" role="tablist">
            {(["test", "production"] as const).map((name) => (
              <button
                key={name}
                type="button"
                role="tab"
                aria-selected={which === name}
                onClick={() => setWhich(name)}
                className={cn(
                  "rounded px-3 py-1 transition-colors duration-150",
                  which === name ? "bg-card font-medium shadow-xs" : "text-muted-foreground",
                )}
              >
                {name === "test" ? "Test URL" : "Production URL"}
              </button>
            ))}
          </div>
          <div className="flex items-start gap-3">
            <span className="mt-0.5 rounded bg-muted px-1.5 font-medium text-muted-foreground text-xs">
              {method}
            </span>
            <code className="min-w-0 flex-1 break-all text-xs">{url}</code>
            <CopyUrlButton key={url} url={url} />
          </div>
          {which === "production" && productionUrl !== url && (
            <p className="text-muted-foreground">
              Live after you publish and turn on Active. A new path needs a publish.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

const NO_CREDENTIAL = "__none";
const NEW_CREDENTIAL = "__new";

/** The MCP node has its own tool picker and argument form. */
const MCP_NODE = "mcp.call_tool";

/** The HTTP Request node can import a cURL command. */
const HTTP_NODE = "http.request";

function withoutProperties(schema: unknown, keys: string[]): unknown {
  const { properties = {}, ...rest } = schema as { properties?: Record<string, unknown> };
  return {
    ...rest,
    properties: Object.fromEntries(Object.entries(properties).filter(([k]) => !keys.includes(k))),
  };
}

// How the node gets its credential: a saved one, or an expression.
const MODES = [
  { value: "text", label: "Text", icon: TextIcon, tip: m.editor_credential_pick_saved() },
  {
    value: "expression",
    label: "Expression",
    icon: ThirdBracketIcon,
    tip: m.editor_credential_from_data(),
  },
] as const;

function CredentialPicker({
  projectSlug,
  node,
  allowedTypes,
  credentials,
  onChange,
  onCreated,
  label,
}: {
  label: string;
  projectSlug: string;
  node: GraphNode;
  allowedTypes: string[];
  credentials: SavedCredential[];
  onChange: (update: (n: GraphNode) => GraphNode) => void;
  onCreated: (credential: SavedCredential) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(false);
  const usable = credentials.filter((c) => allowedTypes.includes(c.type));
  const iconOf = (type: string) => {
    const entry = credentialTypeCatalog.find((t) => t.type === type);
    return <NodeIcon name={entry?.icon ?? "Key01Icon"} src={entry?.iconUrl} />;
  };
  const typeLabel = (type: string) => credentialTypeCatalog.find((t) => t.type === type)?.label;
  const selected = usable.find((c) => c.id === node.credentialId);
  const dynamic = node.credentialExpression !== undefined;
  return (
    <Field>
      <div className="flex items-center justify-between">
        <FieldLabel htmlFor="node-credential">{label}</FieldLabel>
        <div className="flex items-center rounded-md bg-secondary p-px">
          {MODES.map((mode) => {
            const active = (mode.value === "expression") === dynamic;
            return (
              <Tooltip key={mode.value} label={mode.tip}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    if (active) return;
                    onChange((n) => ({
                      ...n,
                      credentialExpression: dynamic ? undefined : "{{ $input.account }}",
                    }));
                  }}
                  className={cn(
                    "flex h-5.5 items-center gap-1 rounded-[5px] px-1.5 text-sm transition-colors duration-150",
                    active
                      ? "bg-surface text-foreground shadow-elevation-base"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <HugeiconsIcon icon={mode.icon} className="size-3" aria-hidden="true" />
                  {mode.label}
                </button>
              </Tooltip>
            );
          })}
        </div>
      </div>
      {dynamic ? (
        <>
          <ExpressionInput
            id="node-credential"
            value={node.credentialExpression ?? ""}
            onChange={(value) => onChange((n) => ({ ...n, credentialExpression: value }))}
          />
          <FieldDescription>
            Gives the name or the id of a credential when the node runs. Replaces the fixed
            credential.
          </FieldDescription>
        </>
      ) : (
        <div className="flex items-center gap-2">
          <Select
            value={node.credentialId ?? NO_CREDENTIAL}
            items={[
              { value: NO_CREDENTIAL, label: m.editor_none() },
              ...usable.map((c) => ({ value: c.id, label: c.name })),
            ]}
            onValueChange={(value) => {
              if (value === NEW_CREDENTIAL) {
                setCreating(true);
                return;
              }
              onChange((n) => ({ ...n, credentialId: value === NO_CREDENTIAL ? null : value }));
            }}
          >
            <SelectTrigger id="node-credential" className="w-full flex-1">
              {selected && iconOf(selected.type)}
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_CREDENTIAL}>{m.editor_none()}</SelectItem>
              {usable.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {iconOf(c.type)}
                  {c.name}
                  <span className="ml-2 text-muted-foreground">{typeLabel(c.type)}</span>
                </SelectItem>
              ))}
              <SelectSeparator />
              <SelectItem value={NEW_CREDENTIAL}>
                <HugeiconsIcon icon={PlusSignIcon} />
                Create new credential
              </SelectItem>
            </SelectContent>
          </Select>
          {selected && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={m.editor_edit_credential()}
              onClick={() => setEditing(true)}
            >
              <HugeiconsIcon icon={PencilEdit02Icon} />
            </Button>
          )}
        </div>
      )}
      {(creating || (editing && selected)) && (
        <CredentialDialog
          key={creating ? "new" : selected?.id}
          projectSlug={projectSlug}
          open
          existing={creating ? undefined : selected}
          allowedTypes={allowedTypes}
          onOpenChange={(open) => {
            if (open) return;
            setCreating(false);
            setEditing(false);
          }}
          onSaved={(saved) => {
            onCreated(saved);
            onChange((n) => ({ ...n, credentialId: saved.id }));
          }}
        />
      )}
    </Field>
  );
}

type Props = {
  tables: TableHint[];
  /** Other workflows of the project, for the Execute Workflow node. */
  workflows: WorkflowHint[];
  /** The time zone of the workflow. A Schedule node without its own time zone uses it. */
  defaultTimezone: string;
  projectSlug: string;
  credentials: SavedCredential[];
  onCredentialCreated: (credential: SavedCredential) => void;
  node: ZerodotFlowNode | null;
  /** True when an edge leads into the node. */
  hasInput: boolean;
  /** The node is on a tool port: it runs as a tool, not as a step. */
  asTool?: boolean;
  /** For a node that joins several inputs (Merge): each input port and whether an edge leads into it. */
  inputPorts: { port: string; connected: boolean }[] | null;
  io: NodeIO | undefined;
  webhookUrl: string | null;
  /** The URL for test events. It works before a publish. */
  testUrl: string | null;
  /** True while the editor waits for a request on the test URL. */
  listening: boolean;
  onListen: () => void;
  onStopListen: () => void;
  onClose: () => void;
  onChange: (update: (node: GraphNode) => GraphNode) => void;
  /** Run this node alone with its last known input. The dialog stays open. */
  onExecuteStep: () => void;
  /** Run the path from the trigger to this node, then stop. Other branches do not run. */
  onRunToHere?: () => void;
  /** True while a run that the dialog started is going. */
  busy: boolean;
  /** Show the node of a past run: no edits, no runs, no pins. */
  readOnly?: boolean;
};

/** Opens on double click: input, parameters and settings, output. */
export const NodeDialog = memo(function NodeDialog({
  tables,
  workflows,
  defaultTimezone,
  projectSlug,
  credentials,
  onCredentialCreated,
  node,
  hasInput,
  asTool = false,
  inputPorts,
  io,
  webhookUrl,
  testUrl,
  listening,
  onListen,
  onStopListen,
  onClose,
  onChange,
  onExecuteStep,
  onRunToHere,
  busy,
  readOnly = false,
}: Props) {
  const graphNode = node?.data.graphNode;
  const loadType = graphNode?.type;
  const loadCredential = graphNode?.credentialId ?? null;
  // Options of a field load on the server, with the credential of the node. Not on a run page.
  const optionsLoad = useMemo(
    () =>
      loadType && !readOnly
        ? {
            key: `${projectSlug}|${loadType}|${loadCredential ?? ""}`,
            load: (input: {
              loader: string;
              config: Record<string, unknown>;
              search?: string;
              cursor?: string;
            }) =>
              loadNodeOptionsFn({
                data: { projectSlug, nodeType: loadType, credentialId: loadCredential, ...input },
              }),
          }
        : null,
    [projectSlug, loadType, loadCredential, readOnly],
  );
  const entry = graphNode ? catalogByType.get(graphNode.type) : undefined;
  const [tab, setTab] = useState<"parameters" | "settings">("parameters");
  const [curlOpen, setCurlOpen] = useState(false);
  const [mocking, setMocking] = useState(false);
  const [inputWidth, setInputWidth] = useState(320);
  const [paramsWidth, setParamsWidth] = useState(440);
  // On a phone one pane shows at a time.
  const mobile = useIsMobile();
  const [pane, setPane] = useState<"input" | "parameters" | "output">("parameters");
  const panesRef = useRef<HTMLDivElement>(null);

  // Keep the output pane at least MIN_PANE wide.
  const resize = (set: (fn: (w: number) => number) => void, other: number, delta: number) => {
    const total = panesRef.current?.clientWidth ?? Number.POSITIVE_INFINITY;
    set((w) => Math.min(total - other - MIN_PANE, Math.max(MIN_PANE, w + delta)));
  };

  const close = () => {
    setTab("parameters");
    setMocking(false);
    onClose();
  };

  const isTrigger = entry?.category === "trigger";
  const reportDetails = (
    side: "input" | "output" | "center",
    extra: Record<string, string | number | boolean> = {},
  ): Record<string, string | number | boolean> => {
    const nodeId = graphNode?.id ?? node?.id ?? "";
    const nodeName = graphNode?.name ?? "";
    const nodeType = graphNode?.type ?? "";
    const nodeCategory = entry?.category ?? "";
    // FeedbackJar accepts flat scalars. Never send credentials, pinned data, or node source.
    const nodeDetails = JSON.stringify({
      id: nodeId,
      name: nodeName,
      type: nodeType,
      category: nodeCategory,
      disabled: graphNode?.disabled ?? false,
      onError: graphNode?.onError ?? "fail",
      alwaysOutputData: graphNode?.alwaysOutputData ?? false,
      executeOnce: graphNode?.executeOnce ?? false,
      retry: graphNode?.retry ?? null,
      hasCredential: Boolean(graphNode?.credentialId || graphNode?.credentialExpression),
      hasPinnedData: graphNode?.pinned != null,
    });
    return {
      pane: side,
      nodeId,
      nodeName,
      nodeType,
      nodeCategory,
      nodeDetails,
      isTrigger,
      ...extra,
    };
  };
  // A supply node is no step: it has no input, no output, and does not run alone.
  const isSupply =
    (entry !== undefined &&
      graphNode !== undefined &&
      suppliesOf(entry, graphNode.config) !== undefined) ||
    asTool;
  const isWebhookNode = graphNode?.type === "trigger.webhook";
  // A service calls the test URL of some triggers, not a person. The URL is not for them.
  const serviceHint = entry?.webhookTest?.hint;
  // Each node says which credential types apply for its current config.
  const credentialTypes =
    graphNode && entry
      ? visibleCredentialTypes(
          entry.credentialTypes,
          entry.credentialRules as Record<string, ShowRules>,
          (key) => graphNode.config[key],
        )
      : [];
  const picker =
    graphNode && entry ? (
      <CredentialPicker
        label="Credential"
        projectSlug={projectSlug}
        node={graphNode}
        allowedTypes={credentialTypes}
        credentials={credentials}
        onChange={onChange}
        onCreated={onCredentialCreated}
      />
    ) : null;
  const pinned = graphNode?.pinned ?? null;
  // A past run shows what the node gave then, not the data pinned now.
  const output = io?.output !== undefined ? io.output : readOnly ? undefined : pinned?.data;
  // The input view stays the same while the person edits the name or the parameters.
  const inputData = io?.input;
  const inputView = useMemo(
    () =>
      inputData === undefined ? null : (
        <AfterPaint>
          <OutputView value={inputData} dragRoot="$input" />
        </AfterPaint>
      ),
    [inputData],
  );

  return (
    <Dialog open={node !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="top-[calc(50%+1.5rem)] flex h-[min(60rem,calc(100svh-6rem))] w-[min(112rem,92vw)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
        {graphNode && (
          <>
            <DialogHeader className="border-b px-4 py-2 pr-12">
              <DialogTitle className="flex items-center gap-2">
                <NodeIcon
                  name={entry?.icon ?? "CircleIcon"}
                  src={entry?.iconUrl}
                  category={entry?.category}
                />
                {readOnly ? (
                  <span className="min-w-0 truncate font-semibold">{graphNode.name}</span>
                ) : (
                  <Input
                    aria-label={m.editor_node_name()}
                    value={graphNode.name}
                    className="h-6 w-72 border-transparent bg-transparent font-semibold shadow-none max-md:w-0 max-md:flex-1"
                    onChange={(event) => onChange((n) => ({ ...n, name: event.target.value }))}
                  />
                )}
                {!isSupply && !isTrigger && !readOnly && onRunToHere && (
                  <Button
                    size="xs"
                    variant="outline"
                    className="ml-auto"
                    disabled={busy}
                    onClick={onRunToHere}
                  >
                    {m.editor_run_to_here()}
                  </Button>
                )}
                {!isSupply && !readOnly && isTrigger && listening && (
                  <Button size="xs" variant="outline" className="ml-auto" onClick={onStopListen}>
                    {m.editor_stop_listening()}
                  </Button>
                )}
                {!isSupply && !readOnly && !(isTrigger && listening) && (
                  <Button
                    size="xs"
                    className={!isTrigger && onRunToHere ? undefined : "ml-auto"}
                    disabled={busy}
                    onClick={onExecuteStep}
                  >
                    {busy ? (
                      <HugeiconsIcon icon={Loading03Icon} className="animate-spin" />
                    ) : (
                      <HugeiconsIcon icon={PlayIcon} />
                    )}
                    {busy ? "Running…" : m.editor_execute_step()}
                  </Button>
                )}
              </DialogTitle>
            </DialogHeader>
            {mobile && (
              <div className="flex border-b px-2" role="tablist" aria-label={m.editor_panes()}>
                {(["input", "parameters", "output"] as const).map((name) => (
                  <button
                    key={name}
                    type="button"
                    role="tab"
                    aria-selected={pane === name}
                    onClick={() => setPane(name)}
                    className={cn(
                      "-mb-px flex-1 border-b-2 py-2 capitalize transition-colors duration-150",
                      pane === name
                        ? "border-primary font-medium text-foreground"
                        : "border-transparent text-muted-foreground",
                    )}
                  >
                    {name === "input" && isTrigger ? "Trigger" : name}
                  </button>
                ))}
              </div>
            )}
            <div ref={panesRef} className="flex min-h-0 min-w-0 flex-1">
              <Pane
                title={isTrigger ? "Trigger" : "Input"}
                className={cn(
                  "shrink-0 bg-muted/40",
                  mobile && (pane === "input" ? "w-full overflow-y-auto" : "hidden"),
                )}
                style={mobile ? undefined : { width: inputWidth }}
              >
                {mobile && pane !== "input" ? null : isTrigger && !readOnly ? (
                  listening ? (
                    <EmptyState
                      icon={
                        <HugeiconsIcon
                          icon={FlashIcon}
                          className="size-5 animate-pulse text-primary"
                        />
                      }
                      title={m.editor_listening_test_event()}
                    >
                      {serviceHint && <p>{serviceHint}</p>}
                      {testUrl && !serviceHint && (
                        <>
                          <p>{m.editor_send_request_to()}</p>
                          <div className="flex max-w-full items-start gap-1 rounded-md bg-card p-2">
                            <code className="min-w-0 break-all text-xs">{testUrl}</code>
                            <CopyUrlButton url={testUrl} />
                          </div>
                        </>
                      )}
                      <Button variant="outline" onClick={onStopListen}>
                        {m.editor_stop_listening()}
                      </Button>
                    </EmptyState>
                  ) : (
                    <EmptyState
                      icon={<HugeiconsIcon icon={FlashIcon} className="size-5" />}
                      title={`Pull in events from ${entry?.label}`}
                    >
                      <Button disabled={busy || !testUrl} onClick={onListen}>
                        {m.editor_listen_test_event()}
                      </Button>
                      <p className="max-w-xs">
                        {serviceHint
                          ? `${serviceHint}. The workflow does not need a publish.`
                          : m.editor_send_one_request()}
                      </p>
                    </EmptyState>
                  )
                ) : inputPorts && inputPorts.length > 1 ? (
                  <div className="flex flex-col gap-4 p-3" data-testid="join-inputs">
                    {inputPorts.map(({ port, connected }, index) => {
                      const value =
                        io?.input !== null && typeof io?.input === "object"
                          ? (io.input as Record<string, unknown>)[port]
                          : undefined;
                      return (
                        <section key={port} className="flex flex-col gap-1.5">
                          <h3 className="font-medium">Input {index + 1}</h3>
                          {!connected ? (
                            <p className="text-muted-foreground">{m.editor_not_connected()}</p>
                          ) : value === undefined ? (
                            <p className="text-muted-foreground">
                              {io?.input === undefined && !readOnly
                                ? m.editor_run_test_to_see_input()
                                : m.editor_no_data()}
                            </p>
                          ) : (
                            <AfterPaint>
                              <OutputView
                                value={value}
                                itemRoot={`$input[${JSON.stringify(port)}]`}
                              />
                            </AfterPaint>
                          )}
                        </section>
                      );
                    })}
                  </div>
                ) : !hasInput && !isSupply && !isTrigger ? (
                  <EmptyState icon={<NoInputArt />} title={m.editor_no_input_connected()} />
                ) : io?.input === undefined && isSupply ? (
                  <EmptyState
                    icon={<HugeiconsIcon icon={Logout03Icon} className="size-5" />}
                    title={m.editor_no_calls_yet()}
                  >
                    {!readOnly && <p>{m.editor_run_workflow_last_call()}</p>}
                  </EmptyState>
                ) : io?.input === undefined ? (
                  <EmptyState
                    icon={<HugeiconsIcon icon={Logout03Icon} className="size-5" />}
                    title={m.editor_no_input_data()}
                  >
                    {!readOnly && <p>{m.editor_run_test_to_see_input_period()}</p>}
                  </EmptyState>
                ) : (
                  inputView
                )}
              </Pane>

              <ResizeHandle
                label={m.editor_resize_input_pane()}
                onDrag={(d) => resize(setInputWidth, paramsWidth, d)}
              />

              <section
                className={cn(
                  "flex min-h-0 shrink-0 flex-col",
                  mobile && (pane === "parameters" ? "w-full" : "hidden"),
                )}
                style={mobile ? undefined : { width: paramsWidth }}
              >
                <div className="flex items-center gap-4 border-b px-4" role="tablist">
                  {(["parameters", "settings"] as const).map((name) => (
                    <button
                      key={name}
                      type="button"
                      role="tab"
                      aria-selected={tab === name}
                      onClick={() => setTab(name)}
                      className={cn(
                        "-mb-px border-b-2 py-2 capitalize transition-colors duration-150 ease-out motion-reduce:transition-none",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                        "hover:text-foreground",
                        tab === name
                          ? "border-primary font-medium text-primary"
                          : "border-transparent text-muted-foreground",
                      )}
                    >
                      {name}
                    </button>
                  ))}
                  {graphNode.type === HTTP_NODE && !readOnly && tab === "parameters" && (
                    <CurlImportButton onClick={() => setCurlOpen(true)} />
                  )}
                </div>
                <ReadOnlyContext.Provider value={readOnly}>
                  <fieldset
                    disabled={readOnly}
                    className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-4"
                  >
                    {tab === "parameters" ? (
                      <>
                        {testUrl && !serviceHint && (
                          <WebhookUrls
                            testUrl={testUrl}
                            productionUrl={webhookUrl}
                            method={
                              typeof graphNode.config.httpMethod === "string"
                                ? graphNode.config.httpMethod
                                : "POST"
                            }
                          />
                        )}
                        {asTool && (
                          <Field>
                            <FieldLabel htmlFor="tool-description">
                              {m.editor_tool_description()}
                            </FieldLabel>
                            <Textarea
                              id="tool-description"
                              rows={2}
                              placeholder={
                                entry
                                  ? toolDescription({ config: graphNode.config }, entry)
                                  : m.editor_tool_description_help()
                              }
                              value={graphNode.toolDescription ?? ""}
                              onChange={(event) =>
                                onChange((n) => ({
                                  ...n,
                                  toolDescription: event.target.value || undefined,
                                }))
                              }
                            />
                          </Field>
                        )}
                        {graphNode.type === HTTP_NODE && !readOnly && (
                          <CurlImport
                            key={graphNode.id}
                            open={curlOpen}
                            onOpenChange={setCurlOpen}
                            projectSlug={projectSlug}
                            onConfig={(update) =>
                              onChange((n) => ({ ...n, config: update(n.config) }))
                            }
                            onCredential={(id) => onChange((n) => ({ ...n, credentialId: id }))}
                            onCredentialCreated={onCredentialCreated}
                          />
                        )}
                        {entry && !isWebhookNode && credentialTypes.length > 0 && picker}
                        {entry && (
                          <FromAIContext.Provider value={asTool}>
                            <OptionsLoadContext.Provider value={optionsLoad}>
                              <SchemaForm
                                tables={tables}
                                workflows={workflows}
                                defaultTimezone={defaultTimezone}
                                after={
                                  isWebhookNode && credentialTypes.length > 0
                                    ? { authentication: picker }
                                    : undefined
                                }
                                schema={
                                  graphNode.type === MCP_NODE
                                    ? withoutProperties(entry.configSchema, ["tool", "arguments"])
                                    : entry.configSchema
                                }
                                value={graphNode.config}
                                onChange={(config) => onChange((n) => ({ ...n, config }))}
                              />
                            </OptionsLoadContext.Provider>
                          </FromAIContext.Provider>
                        )}
                        {graphNode.type === MCP_NODE && (
                          <McpToolFields
                            projectSlug={projectSlug}
                            credentialId={graphNode.credentialId}
                            config={graphNode.config}
                            onChange={(config) => onChange((n) => ({ ...n, config }))}
                          />
                        )}
                      </>
                    ) : (
                      <Settings node={graphNode} onChange={onChange} />
                    )}
                  </fieldset>
                </ReadOnlyContext.Provider>
                <div className="border-t px-4 py-2 text-center">
                  <ReportIssue
                    onOpen={close}
                    details={reportDetails("center", {
                      hasError: Boolean(io?.error),
                      hasOutput: output !== undefined,
                      mocking,
                      ...(Array.isArray(output) ? { itemCount: output.length } : {}),
                    })}
                  />
                </div>
              </section>

              <ResizeHandle
                label={m.editor_resize_parameters_pane()}
                onDrag={(d) => resize(setParamsWidth, inputWidth, d)}
              />

              <Pane
                title={
                  <span className="flex items-center gap-2">
                    {m.editor_output()}
                    {output !== undefined && (
                      <OutputStatus
                        hasError={Boolean(io?.error)}
                        startedAt={io?.startedAt}
                        executionTimeMs={io?.executionTimeMs}
                      />
                    )}
                  </span>
                }
                className={cn(
                  "min-w-0 flex-1 bg-muted/40",
                  mobile && pane !== "output" && "hidden",
                  mobile && "overflow-y-auto",
                )}
              >
                {mobile && pane !== "output" ? null : mocking ? (
                  <MockEditor
                    onCancel={() => setMocking(false)}
                    onSave={(data) => {
                      onChange((n) => ({ ...n, pinned: { port: "out", data } }));
                      setMocking(false);
                    }}
                  />
                ) : output === undefined && isSupply ? (
                  <EmptyState
                    icon={<HugeiconsIcon icon={Login03Icon} className="size-5" />}
                    title={m.editor_no_calls_yet()}
                  />
                ) : output === undefined && io?.error ? (
                  <EmptyState
                    icon={<HugeiconsIcon icon={Alert02Icon} className="size-5 text-destructive" />}
                    title={m.editor_node_failed()}
                  >
                    <p role="alert" className="max-w-md font-mono break-words text-destructive">
                      {io.error.message}
                    </p>
                    {io.error.path && <p>At {io.error.path}</p>}
                  </EmptyState>
                ) : output === undefined ? (
                  <EmptyState
                    icon={<HugeiconsIcon icon={Login03Icon} className="size-5" />}
                    title={m.editor_no_output_data()}
                  >
                    {!readOnly && (
                      <p>
                        Run a test, or{" "}
                        <button
                          type="button"
                          className="font-medium text-foreground underline underline-offset-2"
                          onClick={() => setMocking(true)}
                        >
                          set mock data
                        </button>
                        .
                      </p>
                    )}
                  </EmptyState>
                ) : (
                  <>
                    {pinned && !readOnly && (
                      <span className="text-muted-foreground">
                        Pinned. Test runs skip this node.
                      </span>
                    )}
                    <AfterPaint>
                      <OutputView
                        value={output}
                        nodeName={graphNode?.name || undefined}
                        actions={
                          // A supply node is no step, so its data cannot be pinned.
                          isSupply || readOnly ? undefined : (
                            <Button
                              variant={pinned ? "default" : "outline"}
                              size="xs"
                              onClick={() =>
                                onChange((n) => ({
                                  ...n,
                                  pinned: pinned ? null : { port: io?.port ?? "out", data: output },
                                }))
                              }
                            >
                              <HugeiconsIcon
                                icon={PinIcon}
                                className={cn(
                                  "size-3.5",
                                  pinned && "fill-current",
                                )}
                              />
                            </Button>
                          )
                        }
                      />
                    </AfterPaint>
                  </>
                )}
                {io?.error && output !== undefined && (
                  <p role="alert" className="text-destructive">
                    {io.error.message}
                    {io.error.path ? ` (at ${io.error.path})` : ""}
                  </p>
                )}
                {io?.logs && io.logs.length > 0 && (
                  <section className="flex flex-col gap-1">
                    <h3 className="font-medium text-muted-foreground">{m.editor_logs()}</h3>
                    <pre className="max-h-64 overflow-auto rounded-md border bg-card p-2 font-mono whitespace-pre-wrap">
                      {io.logs.map((entry, i) => (
                        <div
                          // biome-ignore lint/suspicious/noArrayIndexKey: the list does not change
                          key={i}
                          className={
                            entry.level === "error"
                              ? "text-destructive"
                              : entry.level === "warn" || entry.level === "debug"
                                ? "text-muted-foreground"
                                : undefined
                          }
                        >
                          {entry.message}
                        </div>
                      ))}
                    </pre>
                  </section>
                )}
              </Pane>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
});
