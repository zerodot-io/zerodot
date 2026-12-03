// SPDX-License-Identifier: AGPL-3.0-only
import { useChat } from "@ai-sdk/react";
import {
  AiMagicIcon,
  AlertCircleIcon,
  ArrowRight01Icon,
  ArrowUp01Icon,
  Cancel01Icon,
  Copy01Icon,
  Delete02Icon,
  HistoryIcon,
  PlusSignIcon,
  Settings02Icon,
  SidebarRight01Icon,
  StopIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link } from "@tanstack/react-router";
import type { AiChatThreadSummary } from "@zerodot/db";
import type { AvailableAiModel } from "@zerodot/server/ai-providers";
import {
  Button,
  Drawer,
  DrawerContent,
  DrawerTitle,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  Spinner,
  Tabs,
  TabsContent,
  TabsIndicator,
  TabsList,
  TabsTrigger,
  Textarea,
  Tooltip,
  useIsMobile,
} from "@zerodot/ui";
import { DefaultChatTransport, getToolName, isTextUIPart, isToolUIPart, type UIMessage } from "ai";
import { InlineLoader, TextLoader } from "generative-loaders";
import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { formatAge } from "../lib/admin-format";
import { deriveThreadTitle, readActiveThreadId, saveActiveThreadId } from "../lib/ai-chat-history";
import { catalogByType } from "../lib/flow";
import { m } from "../lib/i18n";
import { AI_WIDTH_COOKIE, writeCookie } from "../lib/ui-cookies";
import { createApiKeyFn, getMcpUrlFn } from "../server/api-key-fns";
import { getWorkflowFn, listWorkflowsFn } from "../server/fns";
import {
  deleteAiChatThreadFn,
  getAiChatThreadFn,
  listAiChatThreadsFn,
  listAvailableAiModelsFn,
  saveAiChatThreadFn,
} from "../server/settings-fns";
import { MarkdownContent } from "./markdown-content";
import { NodeIcon } from "./node-icon";
import type { BuildWithAiTab } from "./project-sidebar-context";

const EXPIRY_DAYS = 90;
const MODEL_STORAGE_PREFIX = "zerodot:ai-model:";

// Resizable chat pane (desktop). Width persisted per-browser.
const AI_WIDTH_STORAGE = "zerodot:ai-pane-width";
const MIN_AI_WIDTH = 300;
const MAX_AI_WIDTH = 760;
const DEFAULT_AI_WIDTH = 380;
const WIDTH_STEP = 24;

function clampWidth(value: number): number {
  return Math.max(MIN_AI_WIDTH, Math.min(MAX_AI_WIDTH, Math.round(value)));
}

/** The old localStorage width, or null. Used once to migrate to the cookie. */
function readStoredWidth(): number | null {
  try {
    const raw = localStorage.getItem(AI_WIDTH_STORAGE);
    const n = raw ? Number.parseInt(raw, 10) : Number.NaN;
    return Number.isFinite(n) ? clampWidth(n) : null;
  } catch {
    return null;
  }
}

function saveWidth(value: number) {
  writeCookie(AI_WIDTH_COOKIE, String(value));
  try {
    localStorage.setItem(AI_WIDTH_STORAGE, String(value));
  } catch {
    // storage blocked
  }
}

/** Tactile press feedback with Emil's ease-out curve. */
const PRESSABLE =
  "transition-transform duration-150 [transition-timing-function:cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] disabled:active:scale-100 motion-reduce:transition-none";

function providerIconName(provider: string): string {
  switch (provider) {
    case "anthropic":
      return "claude-ai";
    case "google":
      return "google";
    default:
      return "openai";
  }
}

function providerIconUrl(provider: string): string {
  return `https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/${providerIconName(provider)}.svg`;
}

function modelStorageKey(projectSlug: string): string {
  return `${MODEL_STORAGE_PREFIX}${projectSlug}`;
}

function readSavedModel(projectSlug: string): string | null {
  try {
    return localStorage.getItem(modelStorageKey(projectSlug));
  } catch {
    return null;
  }
}

function saveSelectedModel(projectSlug: string, value: string) {
  try {
    localStorage.setItem(modelStorageKey(projectSlug), value);
  } catch {
    // storage blocked
  }
}

/** A plain label for each tool, so the chat does not show the tool names. */
const TOOL_LABELS: Record<string, () => string> = {
  list_workflows: m.buildai_tool_list_workflows,
  get_workflow: m.buildai_tool_get_workflow,
  create_workflow: m.buildai_tool_create_workflow,
  update_workflow_draft: m.buildai_tool_update_workflow_draft,
  wait_for_setup: m.buildai_tool_wait_for_setup,
  arrange_workflow: m.buildai_tool_arrange_workflow,
  publish_workflow: m.buildai_tool_publish_workflow,
  set_workflow_active: m.buildai_tool_set_workflow_active,
  export_workflow: m.buildai_tool_export_workflow,
  preview_import: m.buildai_tool_preview_import,
  import_workflow: m.buildai_tool_import_workflow,
  list_workflow_shares: m.buildai_tool_list_workflow_shares,
  create_workflow_share: m.buildai_tool_create_workflow_share,
  update_workflow_share: m.buildai_tool_update_workflow_share,
  run_workflow: m.buildai_tool_run_workflow,
  test_workflow: m.buildai_tool_test_workflow,
  list_runs: m.buildai_tool_list_runs,
  get_run: m.buildai_tool_get_run,
  retry_run: m.buildai_tool_retry_run,
  list_workflow_versions: m.buildai_tool_list_workflow_versions,
  restore_workflow_version: m.buildai_tool_restore_workflow_version,
  list_node_types: m.buildai_tool_list_node_types,
  search_node_catalog: m.buildai_tool_search_node_catalog,
  get_node_type: m.buildai_tool_get_node_type,
  list_credentials: m.buildai_tool_list_credentials,
  get_insights: m.buildai_tool_get_insights,
  list_variables: m.buildai_tool_list_variables,
  set_variable: m.buildai_tool_set_variable,
  list_tables: m.buildai_tool_list_tables,
  query_rows: m.buildai_tool_query_rows,
  insert_rows: m.buildai_tool_insert_rows,
  update_rows: m.buildai_tool_update_rows,
};

/** "some_new_tool" becomes "Some new tool" when the tool has no label yet. */
function toolLabel(name: string): string {
  const label = TOOL_LABELS[name];
  if (label) return label();
  const text = name.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function createdWorkflowIdFromOutput(toolName: string, output: unknown): string | null {
  if (toolName !== "create_workflow" || !output || typeof output !== "object") return null;
  const id = (output as { id?: unknown }).id;
  return typeof id === "string" && id.length > 0 ? id : null;
}

function ToolCallRow({
  projectSlug,
  currentWorkflowId,
  part,
}: {
  projectSlug: string;
  currentWorkflowId?: string;
  part: Extract<UIMessage["parts"][number], { toolCallId: string }>;
}) {
  const [open, setOpen] = useState(false);
  const name = getToolName(part);
  const isError = part.state === "output-error";
  const isDone = part.state === "output-available";
  const createdId = isDone ? createdWorkflowIdFromOutput(name, part.output) : null;

  return (
    <div className="ai-msg-enter overflow-hidden rounded-lg border bg-background/70 text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left transition-colors duration-150 ease-out hover:bg-muted/50"
      >
        <span className="flex min-w-0 items-center gap-2">
          {isError ? (
            <HugeiconsIcon icon={AlertCircleIcon} className="size-3.5 shrink-0 text-destructive" />
          ) : isDone ? (
            <HugeiconsIcon icon={Tick02Icon} className="size-3.5 shrink-0 text-emerald-600" />
          ) : (
            <InlineLoader variant="orbit" size={13} color="var(--primary)" />
          )}
          <span className="truncate font-medium text-foreground">{toolLabel(name)}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
          <span>
            {isError
              ? m.buildai_tool_error()
              : isDone
                ? m.buildai_tool_done()
                : m.buildai_tool_running()}
          </span>
          <HugeiconsIcon
            icon={ArrowRight01Icon}
            className={`size-3 transition-transform duration-150 [transition-timing-function:cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
          />
        </span>
      </button>
      {createdId && createdId !== currentWorkflowId && (
        <div className="border-t px-2.5 py-1.5">
          <Link
            to="/p/$projectSlug/workflows/$workflowId"
            params={{ projectSlug, workflowId: createdId }}
            className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
          >
            Open workflow
            <HugeiconsIcon icon={ArrowRight01Icon} className="size-3" />
          </Link>
        </div>
      )}
      {open && (
        <div className="space-y-1.5 border-t bg-muted/30 p-2 font-mono text-[11px] text-muted-foreground">
          {"input" in part && part.input !== undefined && (
            <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all">
              {JSON.stringify(part.input, null, 2)}
            </pre>
          )}
          {isDone && part.output !== undefined && (
            <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-all border-t pt-1.5 text-foreground">
              {typeof part.output === "string" ? part.output : JSON.stringify(part.output, null, 2)}
            </pre>
          )}
          {isError && part.errorText && (
            <p className="border-t pt-1.5 text-destructive">{part.errorText}</p>
          )}
        </div>
      )}
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={PRESSABLE}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }}
    >
      <HugeiconsIcon icon={Copy01Icon} className="size-3.5" />
      {copied ? m.common_copied() : m.common_copy()}
    </Button>
  );
}

function Snippet({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-2">
      <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg border bg-muted/60 p-2.5 font-mono text-xs">
        {text}
      </pre>
      <div className="flex justify-end">
        <CopyButton text={text} />
      </div>
    </div>
  );
}

function clientConfig(url: string, key: string): string {
  return JSON.stringify(
    { mcpServers: { zerodot: { url, headers: { Authorization: `Bearer ${key}` } } } },
    null,
    2,
  );
}

function McpPromptPane({
  projectSlug,
  canCreateKey,
  workflowId,
  onCreated,
}: {
  projectSlug: string;
  canCreateKey: boolean;
  workflowId?: string;
  onCreated?: () => void;
}) {
  const [key, setKey] = useState<string | null>(null);
  const [existingKey, setExistingKey] = useState("");
  const [url, setUrl] = useState<string | null>(null);
  const defaultPrompt = workflowId
    ? m.buildai_prompt_edit({ id: workflowId })
    : m.buildai_prompt_new();
  const [prompt, setPrompt] = useState<string>(defaultPrompt);
  const [promptEdited, setPromptEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // Keep the starter prompt synced to the active workflow until the user edits it.
  useEffect(() => {
    if (!promptEdited) {
      setPrompt(workflowId ? m.buildai_prompt_edit({ id: workflowId }) : m.buildai_prompt_new());
    }
  }, [workflowId, promptEdited]);

  useEffect(() => {
    let active = true;
    getMcpUrlFn({ data: { projectSlug } })
      .then((result) => active && setUrl(result.url))
      .catch(() => active && setUrl(`${window.location.origin}/mcp`));
    return () => {
      active = false;
    };
  }, [projectSlug]);

  async function onCreate() {
    setError(null);
    setPending(true);
    try {
      const result = await createApiKeyFn({
        data: {
          projectSlug,
          name: m.buildai_key_name(),
          role: "member",
          expiresInDays: EXPIRY_DAYS,
        },
      });
      setKey(result.key);
      onCreated?.();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : m.buildai_failed());
    } finally {
      setPending(false);
    }
  }

  const mcpUrl = url ?? "";
  const json = key ? clientConfig(mcpUrl, key) : "";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-3.5 text-sm">
      {/* Connection card */}
      <section className="flex flex-col gap-3 rounded-xl border bg-card p-3.5 shadow-sm">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-foreground">{m.buildai_connect_title()}</h3>
          <span className="text-[11px] text-muted-foreground">{m.buildai_mcp_connect_hint()}</span>
        </div>

        <div className="flex flex-col gap-1.5 rounded-lg border bg-muted/40 p-2.5">
          <span className="text-xs font-medium text-foreground">{m.buildai_mcp_url_label()}</span>
          <Snippet text={mcpUrl || "…"} />
        </div>

        <p className="text-xs text-muted-foreground">{m.buildai_mcp_reuse_key()}</p>

        {key === null ? (
          <>
            {canCreateKey ? (
              <>
                <p className="text-xs text-muted-foreground">{m.buildai_key_note()}</p>
                {error && (
                  <p role="alert" className="text-xs text-destructive">
                    {error}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    className={PRESSABLE}
                    disabled={pending || url === null}
                    onClick={onCreate}
                  >
                    {pending && <Spinner />}
                    {m.buildai_create_key()}
                  </Button>
                </div>
              </>
            ) : (
              <p role="status" className="text-xs text-muted-foreground">
                {m.buildai_admin_only()}
              </p>
            )}

            <div className="flex flex-col gap-2 border-t pt-3">
              <span className="text-xs font-medium text-foreground">
                {m.buildai_use_existing_key()}
              </span>
              <div className="flex items-center gap-2">
                <Input
                  type="password"
                  value={existingKey}
                  onChange={(event) => setExistingKey(event.target.value)}
                  placeholder={m.buildai_existing_key_placeholder()}
                  className="min-w-0 flex-1 text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className={PRESSABLE}
                  disabled={existingKey.trim().length === 0}
                  onClick={() => setKey(existingKey.trim())}
                >
                  {m.buildai_use_key()}
                </Button>
              </div>
            </div>
          </>
        ) : (
          <div className="flex min-w-0 flex-col gap-3">
            <p className="text-xs font-medium text-foreground">{m.buildai_key_once()}</p>
            <Tabs defaultValue="code">
              <TabsList className="w-full">
                <TabsIndicator />
                <TabsTrigger value="code" className="flex-1">
                  {m.buildai_client_code()}
                </TabsTrigger>
                <TabsTrigger value="cursor" className="flex-1">
                  {m.buildai_client_cursor()}
                </TabsTrigger>
                <TabsTrigger value="other" className="flex-1">
                  {m.buildai_client_other()}
                </TabsTrigger>
              </TabsList>
              <TabsContent value="code" className="pt-2">
                <Snippet
                  text={`claude mcp add --transport http zerodot ${mcpUrl} --header "Authorization: Bearer ${key}"`}
                />
              </TabsContent>
              <TabsContent value="cursor" className="space-y-2 pt-2">
                <p className="text-xs text-muted-foreground">{m.buildai_client_hint_cursor()}</p>
                <Snippet text={json} />
              </TabsContent>
              <TabsContent value="other" className="space-y-2 pt-2">
                <p className="text-xs text-muted-foreground">{m.buildai_client_hint_other()}</p>
                <Snippet text={json} />
              </TabsContent>
            </Tabs>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className={`self-start ${PRESSABLE}`}
              onClick={() => {
                setKey(null);
                setExistingKey("");
              }}
            >
              {m.buildai_use_another_key()}
            </Button>
          </div>
        )}
      </section>

      {/* Starter prompt */}
      <section className="flex flex-col gap-2 rounded-xl border bg-card p-3.5 shadow-sm">
        <span className="text-xs font-medium text-foreground">{m.buildai_prompt_label()}</span>
        <Textarea
          value={prompt}
          rows={4}
          className="text-xs leading-relaxed"
          onChange={(event) => {
            setPromptEdited(true);
            setPrompt(event.target.value);
          }}
        />
        <div className="flex justify-end">
          <CopyButton text={prompt} />
        </div>
      </section>
    </div>
  );
}

function AiChatPane({
  projectSlug,
  threadId,
  initialMessages,
  workflowId,
  instanceAdmin,
  focusTick,
  onSwitchToMcp,
  onMessagesSaved,
}: {
  projectSlug: string;
  threadId: string;
  initialMessages: UIMessage[];
  workflowId?: string;
  instanceAdmin: boolean;
  focusTick: number;
  onSwitchToMcp: () => void;
  onMessagesSaved: (threadId: string, messages: UIMessage[]) => void;
}) {
  const [models, setModels] = useState<AvailableAiModel[] | null>(null);
  const [selectedModel, setSelectedModel] = useState<string>("");
  const [input, setInput] = useState("");
  const [queued, setQueued] = useState<string[]>([]);
  const [busyAction, setBusyAction] = useState<"queue" | "steer">("queue");
  const [workflows, setWorkflows] = useState<Array<{ id: string; name: string; active: boolean }>>(
    [],
  );
  const [workflowNodes, setWorkflowNodes] = useState<Array<{ name: string; type: string }>>([]);
  const [nodePickerOpen, setNodePickerOpen] = useState(false);
  const [nodePickerQuery, setNodePickerQuery] = useState("");
  const [nodePickerIndex, setNodePickerIndex] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [pickerIndex, setPickerIndex] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottom = useRef(true);
  // The loaded messages are saved already. Saving them again would mark the chat as changed.
  const savedSnapshotRef = useRef(
    initialMessages.length > 0
      ? `${threadId}:${initialMessages.length}:ready:${initialMessages.at(-1)?.parts.length ?? 0}`
      : "",
  );

  const loadModels = useCallback(() => {
    listAvailableAiModelsFn({ data: { projectSlug } })
      .then(({ models: next }) => {
        setModels(next);
        setSelectedModel((current) => {
          if (current && next.some((item) => item.value === current)) return current;
          const saved = readSavedModel(projectSlug);
          if (saved && next.some((item) => item.value === saved)) return saved;
          return next[0]?.value ?? "";
        });
      })
      .catch(() => setModels([]));
  }, [projectSlug]);

  useEffect(() => {
    loadModels();
    const onModelsChanged = () => loadModels();
    window.addEventListener("zerodot:ai-models-changed", onModelsChanged);
    return () => window.removeEventListener("zerodot:ai-models-changed", onModelsChanged);
  }, [loadModels]);

  useEffect(() => {
    listWorkflowsFn({ data: { projectSlug } })
      .then((list) => setWorkflows(list.map((w) => ({ id: w.id, name: w.name, active: w.active }))))
      .catch(() => setWorkflows([]));
  }, [projectSlug]);

  useEffect(() => {
    if (!workflowId) {
      setWorkflowNodes([]);
      return;
    }
    getWorkflowFn({ data: { projectSlug, workflowId } })
      .then((wf) => {
        const graph = wf.draftGraph as { nodes?: Array<{ name: string; type: string }> };
        setWorkflowNodes((graph.nodes ?? []).map((n) => ({ name: n.name, type: n.type })));
      })
      .catch(() => setWorkflowNodes([]));
  }, [projectSlug, workflowId]);

  useEffect(() => {
    if (focusTick > 0) inputRef.current?.focus();
  }, [focusTick]);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/ai/chat",
        // Reconnect to the server-side background turn for this thread instead of POSTing again.
        // Server replays the Valkey stream from the start; useChat resets/rebuilds the assistant message.
        prepareReconnectToStreamRequest: ({ id }) => ({
          api: `/api/ai/chat?projectSlug=${encodeURIComponent(projectSlug)}&threadId=${encodeURIComponent(id)}`,
        }),
      }),
    [projectSlug],
  );

  const { messages, sendMessage, stop, status, error, clearError } = useChat({
    id: threadId,
    messages: initialMessages,
    transport,
    // On mount (project switch back, refresh, reopen tab): replay + live-tail an in-flight background turn.
    resume: true,
  });

  const isBusy = status === "submitted" || status === "streaming";

  // Drain the queued messages once the assistant finishes its current turn.
  // biome-ignore lint/correctness/useExhaustiveDependencies: submit identity changes every render
  useEffect(() => {
    if (isBusy || queued.length === 0) return;
    const next = queued[0];
    if (!next) return;
    setQueued((prev) => prev.slice(1));
    submit(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isBusy, queued]);

  const filteredWorkflows = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    const list = q ? workflows.filter((w) => w.name.toLowerCase().includes(q)) : workflows;
    return list.slice(0, 8);
  }, [workflows, pickerQuery]);

  const filteredNodes = useMemo(() => {
    const q = nodePickerQuery.trim().toLowerCase();
    const list = q
      ? workflowNodes.filter(
          (n) => n.name.toLowerCase().includes(q) || n.type.toLowerCase().includes(q),
        )
      : workflowNodes;
    return list.slice(0, 8);
  }, [workflowNodes, nodePickerQuery]);

  function onInputChange(value: string) {
    setInput(value);
    const atMatch = value.match(/@([^\\s]*)$/);
    const dollarMatch = value.match(/\$([^\\s]*)$/);
    if (atMatch) {
      setPickerQuery(atMatch[1] ?? "");
      setPickerOpen(true);
      setPickerIndex(0);
      setNodePickerOpen(false);
    } else if (dollarMatch) {
      setNodePickerQuery(dollarMatch[1] ?? "");
      setNodePickerOpen(true);
      setNodePickerIndex(0);
      setPickerOpen(false);
    } else {
      setPickerOpen(false);
      setNodePickerOpen(false);
    }
  }

  function insertWorkflow(wf: { id: string; name: string }) {
    setInput((prev) => prev.replace(/@[^\\s]*$/, `@${wf.name} `));
    setPickerOpen(false);
    inputRef.current?.focus();
  }

  function insertNode(node: { name: string }) {
    setInput((prev) => prev.replace(/\$[^\\s]*$/, `$${node.name} `));
    setNodePickerOpen(false);
    inputRef.current?.focus();
  }

  // Stop button: stop listening AND cancel the detached server-side turn (not just abort the local fetch).
  const handleStop = useCallback(async () => {
    try {
      await stop();
    } catch {
      // ignore
    }
    try {
      await fetch(
        `/api/ai/chat?projectSlug=${encodeURIComponent(projectSlug)}&threadId=${encodeURIComponent(threadId)}`,
        { method: "DELETE" },
      );
    } catch {
      // ignore
    }
  }, [projectSlug, threadId, stop]);

  function queueMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    setQueued((prev) => [...prev, trimmed]);
    setInput("");
  }

  async function steerMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || !selectedModel) return;
    stickToBottom.current = true;
    clearError();
    setInput("");
    await handleStop();
    void sendMessage(
      { text: trimmed },
      { body: { projectSlug, model: selectedModel, workflowId } },
    );
  }

  // Persist finished messages (and newly sent user messages) without writing on every streamed token.
  useEffect(() => {
    if (messages.length === 0 || status === "streaming") return;
    const key = `${threadId}:${messages.length}:${status}:${messages.at(-1)?.parts.length ?? 0}`;
    if (savedSnapshotRef.current === key) return;
    savedSnapshotRef.current = key;
    onMessagesSaved(threadId, messages);
  }, [threadId, messages, status, onMessagesSaved]);

  const lastMessage = messages.at(-1);
  const lastPart = lastMessage?.parts.at(-1);
  const lastTextLen = lastPart && isTextUIPart(lastPart) ? lastPart.text.length : 0;
  const scrollTrigger = `${messages.length}:${lastMessage?.parts.length ?? 0}:${lastTextLen}:${status}`;
  useEffect(() => {
    void scrollTrigger;
    const el = scrollRef.current;
    if (!el || !stickToBottom.current) return;
    el.scrollTop = el.scrollHeight;
  }, [scrollTrigger]);

  const groupedModels = useMemo(() => {
    const groups = new Map<string, AvailableAiModel[]>();
    for (const model of models ?? []) {
      const list = groups.get(model.providerLabel) ?? [];
      list.push(model);
      groups.set(model.providerLabel, list);
    }
    return [...groups.entries()];
  }, [models]);

  function onSelectModel(value: string | null) {
    if (!value) return;
    setSelectedModel(value);
    saveSelectedModel(projectSlug, value);
  }

  function submit(text: string) {
    const trimmed = text.trim();
    if (!trimmed || !selectedModel || isBusy) return;
    stickToBottom.current = true;
    clearError();
    setInput("");
    void sendMessage(
      { text: trimmed },
      { body: { projectSlug, model: selectedModel, workflowId } },
    );
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (pickerOpen && filteredWorkflows.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setPickerIndex((i) => Math.min(i + 1, filteredWorkflows.length - 1));
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setPickerIndex((i) => Math.max(i - 1, 0));
        return;
      }
      if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault();
        const selected = filteredWorkflows[pickerIndex];
        if (selected) insertWorkflow(selected);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setPickerOpen(false);
        return;
      }
    }
    if (nodePickerOpen && filteredNodes.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setNodePickerIndex((i) => Math.min(i + 1, filteredNodes.length - 1));
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setNodePickerIndex((i) => Math.max(i - 1, 0));
        return;
      }
      if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault();
        const selected = filteredNodes[nodePickerIndex];
        if (selected) insertNode(selected);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setNodePickerOpen(false);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (isBusy) {
        if (busyAction === "steer") void steerMessage(input);
        else queueMessage(input);
      } else {
        submit(input);
      }
    }
  }

  const hasModels = (models?.length ?? 0) > 0;
  const starters = workflowId
    ? [
        "Inspect this workflow and explain what it does.",
        "Run a test and fix any errors in this workflow.",
      ]
    : [
        "Build a webhook workflow that validates JSON and responds.",
        "List available node types and credentials in this project.",
      ];

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={(event) => {
          const el = event.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden p-3.5"
      >
        {models === null ? (
          <div className="my-auto flex items-center justify-center p-6">
            <InlineLoader
              variant="matrix"
              size={18}
              color="var(--primary)"
              label="Loading models"
            />
          </div>
        ) : !hasModels ? (
          <div className="my-auto">
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <HugeiconsIcon icon={Settings02Icon} />
                </EmptyMedia>
                <EmptyTitle>{m.buildai_no_models_title()}</EmptyTitle>
                <EmptyDescription>{m.buildai_no_models_hint()}</EmptyDescription>
              </EmptyHeader>
              <EmptyContent className="flex-row flex-wrap justify-center">
                <Link to="/p/$projectSlug/settings" params={{ projectSlug }}>
                  <Button type="button" size="sm" variant="outline" className={PRESSABLE}>
                    {m.buildai_open_settings()}
                  </Button>
                </Link>
                {instanceAdmin && (
                  <Link to="/system" search={{ tab: "instance" }}>
                    <Button type="button" size="sm" variant="outline" className={PRESSABLE}>
                      {m.buildai_open_system()}
                    </Button>
                  </Link>
                )}
                <Button type="button" size="sm" className={PRESSABLE} onClick={onSwitchToMcp}>
                  {m.buildai_tab_mcp()}
                </Button>
              </EmptyContent>
            </Empty>
          </div>
        ) : messages.length === 0 ? (
          <div className="my-auto flex flex-col gap-3 px-1 py-6">
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">{m.buildai_empty_title()}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {workflowId ? m.buildai_empty_workflow_hint() : m.buildai_empty_hint()}
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              {starters.map((starter) => (
                <button
                  key={starter}
                  type="button"
                  onClick={() => submit(starter)}
                  className={`rounded-lg border bg-background px-3 py-2 text-left text-xs text-muted-foreground transition-[background-color,color,transform] duration-150 [transition-timing-function:cubic-bezier(0.23,1,0.32,1)] hover:bg-muted hover:text-foreground active:scale-[0.98] motion-reduce:transition-none`}
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === "user";
            if (isUser) {
              const text = msg.parts
                .filter(isTextUIPart)
                .map((p) => p.text)
                .join("\n");
              return (
                <div key={msg.id} className="ai-msg-enter flex justify-end">
                  <div className="max-w-[85%] whitespace-pre-wrap rounded-xl bg-secondary px-3 py-2 text-sm text-foreground">
                    {text}
                  </div>
                </div>
              );
            }
            return (
              <div key={msg.id} className="ai-msg-enter flex flex-col gap-2">
                {msg.parts.map((part, idx) => {
                  if (isTextUIPart(part) && part.text.trim()) {
                    // biome-ignore lint/suspicious/noArrayIndexKey: ordered stream parts
                    return <MarkdownContent key={idx} source={part.text} />;
                  }
                  if (isToolUIPart(part)) {
                    return (
                      <ToolCallRow
                        key={part.toolCallId}
                        projectSlug={projectSlug}
                        currentWorkflowId={workflowId}
                        part={part}
                      />
                    );
                  }
                  return null;
                })}
              </div>
            );
          })
        )}

        {isBusy && (
          <div className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
            <InlineLoader variant="matrix" size={14} color="var(--primary)" />
            <TextLoader
              text="Thinking..."
              variant="focus"
              color="var(--muted-foreground)"
              className="text-xs text-muted-foreground"
            />
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="ai-msg-enter rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {error.message}
          </div>
        )}
      </div>

      {queued.length > 0 && (
        <div className="flex flex-col gap-1.5 border-t bg-muted/30 px-3 py-2">
          <span className="text-xs font-medium text-muted-foreground">
            Queued ({queued.length})
          </span>
          {queued.map((q, idx) => (
            <div
              key={q}
              className="flex items-center gap-2 rounded-md bg-background px-2 py-1 text-xs"
            >
              <span className="min-w-0 flex-1 truncate">{q}</span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => {
                  setQueued((prev) => prev.filter((_, i) => i !== idx));
                  void steerMessage(q);
                }}
              >
                Steer
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => setQueued((prev) => prev.filter((_, i) => i !== idx))}
              >
                Remove
              </Button>
            </div>
          ))}
        </div>
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (isBusy) {
            if (busyAction === "steer") void steerMessage(input);
            else queueMessage(input);
          } else {
            submit(input);
          }
        }}
        className="relative border-t p-3"
      >
        {pickerOpen && filteredWorkflows.length > 0 && (
          <div className="absolute bottom-full left-3 right-3 z-30 mb-1 max-h-48 overflow-y-auto rounded-lg border bg-popover p-1 shadow-md">
            {filteredWorkflows.map((wf, idx) => (
              <button
                key={wf.id}
                type="button"
                onClick={() => insertWorkflow(wf)}
                className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs ${
                  idx === pickerIndex ? "bg-muted" : "hover:bg-muted/60"
                }`}
              >
                <span className="truncate font-medium">{wf.name}</span>
                {wf.active && <span className="text-[10px] text-emerald-600">active</span>}
              </button>
            ))}
          </div>
        )}
        {nodePickerOpen && filteredNodes.length > 0 && (
          <div className="absolute bottom-full left-3 right-3 z-30 mb-1 max-h-48 overflow-y-auto rounded-lg border bg-popover p-1 shadow-md">
            {filteredNodes.map((node, idx) => (
              <button
                key={node.name}
                type="button"
                onClick={() => insertNode(node)}
                className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs ${
                  idx === nodePickerIndex ? "bg-muted" : "hover:bg-muted/60"
                }`}
              >
                <NodeIcon
                  name={catalogByType.get(node.type)?.icon ?? "CircleIcon"}
                  src={catalogByType.get(node.type)?.iconUrl ?? undefined}
                  variant="inline"
                />
                <span className="truncate font-medium">{node.name}</span>
                <span className="text-[10px] text-muted-foreground">{node.type}</span>
              </button>
            ))}
          </div>
        )}
        <InputGroup variant="subtle" className="rounded-xl">
          <InputGroupTextarea
            ref={inputRef}
            value={input}
            rows={2}
            placeholder={`${m.buildai_placeholder()} — type @ for workflows, $ for nodes`}
            className="max-h-36 min-h-11! resize-none text-sm"
            onKeyDown={onKeyDown}
            onChange={(event) => onInputChange(event.target.value)}
          />
          <InputGroupAddon align="block-end" className="justify-between gap-2 pt-1">
            <Select value={selectedModel} onValueChange={onSelectModel} disabled={!hasModels}>
              <SelectTrigger
                size="xs"
                variant="ghost"
                aria-label={m.buildai_model_placeholder()}
                className="min-w-0 max-w-[260px] text-xs text-muted-foreground"
              >
                <SelectValue placeholder={m.buildai_model_placeholder()}>
                  {(value: string | null) => {
                    const found = (models ?? []).find((item) => item.value === value);
                    return found ? (
                      <span className="flex min-w-0 items-center gap-1.5">
                        <img
                          src={providerIconUrl(found.provider)}
                          alt=""
                          className="size-3.5 shrink-0 rounded-sm"
                        />
                        <span className="truncate">
                          {found.providerLabel} · {found.label}
                        </span>
                      </span>
                    ) : (
                      m.buildai_model_placeholder()
                    );
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start" side="top">
                {groupedModels.map(([providerLabel, items]) => (
                  <SelectGroup key={providerLabel}>
                    <SelectLabel>{providerLabel}</SelectLabel>
                    {items.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        <img
                          src={providerIconUrl(item.provider)}
                          alt=""
                          className="size-3.5 shrink-0 rounded-sm"
                        />
                        {item.providerLabel} · {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
            {isBusy ? (
              <div className="flex items-center gap-1">
                <InputGroupButton
                  type="button"
                  size="xs"
                  variant="ghost"
                  aria-label={busyAction === "queue" ? "Queue message" : "Steer current turn"}
                  className="text-xs"
                  onClick={() => setBusyAction((prev) => (prev === "queue" ? "steer" : "queue"))}
                >
                  {busyAction === "queue" ? "Queue" : "Steer"}
                </InputGroupButton>
                <InputGroupButton
                  type="button"
                  size="icon-xs"
                  variant="outline"
                  aria-label={m.buildai_stop()}
                  className={PRESSABLE}
                  onClick={handleStop}
                >
                  <HugeiconsIcon icon={StopIcon} className="size-3.5" />
                </InputGroupButton>
              </div>
            ) : (
              <InputGroupButton
                type="submit"
                size="icon-xs"
                variant="default"
                aria-label={m.buildai_send()}
                className={PRESSABLE}
                disabled={!input.trim() || !selectedModel}
              >
                <HugeiconsIcon icon={ArrowUp01Icon} className="size-3.5" />
              </InputGroupButton>
            )}
          </InputGroupAddon>
        </InputGroup>
      </form>
    </div>
  );
}

/**
 * Permanent docked right sidebar combining in-app AI chat (with model picker) and the MCP setup/prompt.
 * On narrow mobile screens, opens as a bottom drawer instead.
 */
function toMessages(raw: unknown): UIMessage[] {
  return Array.isArray(raw) ? (raw as unknown as UIMessage[]) : [];
}

export function BuildWithAiPanel({
  desktopOpen,
  animate = true,
  mobileOpen,
  tab,
  focusTick,
  onTabChange,
  projectSlug,
  canCreateKey,
  instanceAdmin,
  workflowId,
  initialWidth,
  onClose,
  onKeyCreated,
}: {
  desktopOpen: boolean;
  animate?: boolean;
  mobileOpen: boolean;
  tab: BuildWithAiTab;
  focusTick: number;
  onTabChange: (tab: BuildWithAiTab) => void;
  projectSlug: string;
  canCreateKey: boolean;
  instanceAdmin: boolean;
  workflowId?: string;
  /** Width from the cookie, so the server renders the saved width. Null when no cookie yet. */
  initialWidth?: number | null;
  onClose: () => void;
  onKeyCreated?: () => void;
}) {
  const isMobile = useIsMobile();

  // Resizable chat pane (desktop only). Drag the left edge; keyboard arrows adjust. Persisted.
  const [width, setWidth] = useState<number>(initialWidth ?? DEFAULT_AI_WIDTH);
  const [dragging, setDragging] = useState(false);
  const widthRef = useRef(width);
  widthRef.current = width;

  // Migration: no cookie yet. Use the old localStorage width once. It runs before the save effect.
  useEffect(() => {
    if (initialWidth != null) return;
    const stored = readStoredWidth();
    if (stored !== null) setWidth(stored);
  }, [initialWidth]);

  useEffect(() => {
    if (!dragging) saveWidth(width);
  }, [width, dragging]);

  const onResizePointerDown = useCallback((event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = widthRef.current;
    const maxWidth = Math.min(MAX_AI_WIDTH, Math.max(MIN_AI_WIDTH, window.innerWidth - 320));
    setDragging(true);

    const onMove = (e: globalThis.PointerEvent) => {
      // Pane is on the right; dragging its left edge leftward widens it.
      const next = Math.max(MIN_AI_WIDTH, Math.min(maxWidth, startWidth + (startX - e.clientX)));
      setWidth(Math.round(next));
    };
    const onUp = () => {
      setDragging(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }, []);

  const onResizeKeyDown = useCallback((event: KeyboardEvent) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setWidth((w) => clampWidth(w + WIDTH_STEP));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setWidth((w) => clampWidth(w - WIDTH_STEP));
    } else if (event.key === "Home") {
      event.preventDefault();
      setWidth(MIN_AI_WIDTH);
    } else if (event.key === "End") {
      event.preventDefault();
      setWidth(MAX_AI_WIDTH);
    }
  }, []);
  const [threads, setThreads] = useState<AiChatThreadSummary[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [initialMessages, setInitialMessages] = useState<UIMessage[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  // True when the saved chats of the project are loaded.
  const [loaded, setLoaded] = useState(false);

  // Restore saved chat history and last active thread from the DB for this project.
  useEffect(() => {
    let active = true;
    // Drop any previously rendered thread immediately so a stale threadId isn't used against the new project.
    setThreadId(null);
    setInitialMessages([]);
    setLoaded(false);
    const preferredId = readActiveThreadId(projectSlug);

    listAiChatThreadsFn({ data: { projectSlug } })
      .then(async (list) => {
        if (!active) return;
        setThreads(list);
        const target =
          (preferredId ? list.find((item) => item.id === preferredId) : undefined) ?? list[0];
        if (target) {
          const detail = await getAiChatThreadFn({ data: { projectSlug, id: target.id } });
          if (!active) return;
          if (detail) {
            setThreadId(detail.id);
            setInitialMessages(toMessages(detail.messages));
            saveActiveThreadId(projectSlug, detail.id);
            setLoaded(true);
            return;
          }
        }
        const freshId = crypto.randomUUID();
        setThreadId(freshId);
        setInitialMessages([]);
        saveActiveThreadId(projectSlug, freshId);
        setLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        const freshId = crypto.randomUUID();
        setThreadId(freshId);
        setInitialMessages([]);
        setLoaded(true);
      });

    return () => {
      active = false;
    };
  }, [projectSlug]);

  const startNewChat = useCallback(() => {
    const freshId = crypto.randomUUID();
    setThreadId(freshId);
    setInitialMessages([]);
    saveActiveThreadId(projectSlug, freshId);
    onTabChange("chat");
  }, [projectSlug, onTabChange]);

  // Each workflow has its own chats. When the open workflow changes, show its newest chat.
  // A workflow without a chat, for example a new one, gets a new chat.
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  const threadIdRef = useRef(threadId);
  threadIdRef.current = threadId;
  useEffect(() => {
    if (!loaded || !workflowId) return;
    const list = threadsRef.current;
    const current = list.find((item) => item.id === threadIdRef.current);
    // No saved chat yet: the chat is empty, so it can stay.
    if (!current || current.workflowId === workflowId) return;
    const latest = list.find((item) => item.workflowId === workflowId);
    if (!latest) {
      const freshId = crypto.randomUUID();
      setThreadId(freshId);
      setInitialMessages([]);
      saveActiveThreadId(projectSlug, freshId);
      return;
    }
    let active = true;
    void getAiChatThreadFn({ data: { projectSlug, id: latest.id } }).then((detail) => {
      if (!active || !detail) return;
      setThreadId(detail.id);
      setInitialMessages(toMessages(detail.messages));
      saveActiveThreadId(projectSlug, detail.id);
    });
    return () => {
      active = false;
    };
  }, [loaded, workflowId, projectSlug]);

  const selectThread = useCallback(
    async (summary: AiChatThreadSummary) => {
      setHistoryOpen(false);
      onTabChange("chat");
      const detail = await getAiChatThreadFn({ data: { projectSlug, id: summary.id } });
      if (!detail) return;
      setThreadId(detail.id);
      setInitialMessages(toMessages(detail.messages));
      saveActiveThreadId(projectSlug, detail.id);
    },
    [projectSlug, onTabChange],
  );

  const removeThread = useCallback(
    async (id: string) => {
      await deleteAiChatThreadFn({ data: { projectSlug, id } });
      setThreads((current) => {
        const remaining = current.filter((item) => item.id !== id);
        if (id === threadId) {
          const next = remaining[0];
          if (next) {
            void getAiChatThreadFn({ data: { projectSlug, id: next.id } }).then((detail) => {
              if (!detail) return;
              setThreadId(detail.id);
              setInitialMessages(toMessages(detail.messages));
              saveActiveThreadId(projectSlug, detail.id);
            });
          } else {
            const freshId = crypto.randomUUID();
            setThreadId(freshId);
            setInitialMessages([]);
            saveActiveThreadId(projectSlug, freshId);
          }
        }
        return remaining;
      });
    },
    [projectSlug, threadId],
  );

  const handleMessagesSaved = useCallback(
    (id: string, messages: UIMessage[]) => {
      const title = deriveThreadTitle(messages, m.buildai_untitled_chat());
      // A chat keeps the workflow it started on. Only a new chat takes the open workflow.
      const existing = threadsRef.current.find((item) => item.id === id);
      void saveAiChatThreadFn({
        data: {
          projectSlug,
          id,
          title,
          workflowId: existing ? existing.workflowId : (workflowId ?? null),
          messages,
        },
      }).then((saved) => {
        setThreads((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
        saveActiveThreadId(projectSlug, saved.id);
      });
    },
    [projectSlug, workflowId],
  );

  const currentThreadHasMessages =
    initialMessages.length > 0 ||
    (threadId !== null && threads.some((item) => item.id === threadId));

  const body = (
    <>
      <header className="flex min-w-0 items-center justify-between gap-2 border-b px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <HugeiconsIcon
            icon={AiMagicIcon}
            className="size-4 shrink-0 text-primary"
            aria-label="AI"
          />
          <span className="truncate text-sm font-semibold">{m.buildai_title()}</span>
          {null}
        </div>
        <div className="flex items-center gap-1">
          <Tabs value={tab} onValueChange={(v) => onTabChange(v as BuildWithAiTab)}>
            <TabsList size="sm">
              <TabsIndicator />
              <TabsTrigger value="chat">{m.buildai_tab_chat()}</TabsTrigger>
              <TabsTrigger value="mcp">{m.buildai_tab_mcp()}</TabsTrigger>
            </TabsList>
          </Tabs>
          <Popover open={historyOpen} onOpenChange={setHistoryOpen}>
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={m.buildai_history()}
                  title={m.buildai_history()}
                  className={PRESSABLE}
                />
              }
            >
              <HugeiconsIcon icon={HistoryIcon} className="size-3.5" />
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 p-1.5">
              <div className="flex items-center justify-between px-2 py-1.5">
                <span className="text-xs font-semibold text-foreground">{m.buildai_history()}</span>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className={`h-6 px-1.5 text-xs ${PRESSABLE}`}
                  onClick={() => {
                    setHistoryOpen(false);
                    startNewChat();
                  }}
                >
                  <HugeiconsIcon icon={PlusSignIcon} className="size-3" />
                  {m.buildai_new_chat()}
                </Button>
              </div>
              {threads.length === 0 ? (
                <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                  {m.buildai_history_empty()}
                </p>
              ) : (
                <ul className="max-h-72 space-y-0.5 overflow-y-auto">
                  {threads.map((item) => {
                    const active = item.id === threadId;
                    return (
                      <li
                        key={item.id}
                        className={`group flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs transition-colors duration-150 ${active ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"}`}
                      >
                        <button
                          type="button"
                          onClick={() => void selectThread(item)}
                          className="flex min-w-0 flex-1 flex-col gap-0.5 text-left"
                        >
                          <span className="truncate font-medium text-foreground">{item.title}</span>
                          <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                            <span>
                              {formatAge(Date.now() - new Date(item.updatedAt).getTime())}
                            </span>
                            <span>·</span>
                            <span>{item.messageCount}</span>
                            {item.workflowId && (
                              <>
                                <span>·</span>
                                <span className="font-mono">{item.workflowId.slice(0, 6)}</span>
                              </>
                            )}
                          </span>
                        </button>
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          aria-label={m.buildai_delete_chat()}
                          className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                          onClick={() => void removeThread(item.id)}
                        >
                          <HugeiconsIcon icon={Delete02Icon} className="size-3" />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </PopoverContent>
          </Popover>
          {tab === "chat" && currentThreadHasMessages && (
            <Tooltip label={m.buildai_new_chat()} side="bottom">
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={m.buildai_new_chat()}
                className={PRESSABLE}
                onClick={startNewChat}
              >
                <HugeiconsIcon icon={PlusSignIcon} className="size-3.5" />
              </Button>
            </Tooltip>
          )}
          <Tooltip label={m.buildai_close()} side="bottom">
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={m.buildai_close()}
              className={PRESSABLE}
              onClick={onClose}
            >
              <HugeiconsIcon
                icon={isMobile ? Cancel01Icon : SidebarRight01Icon}
                className="size-3.5"
              />
            </Button>
          </Tooltip>
        </div>
      </header>

      {tab === "chat" ? (
        threadId ? (
          <AiChatPane
            key={`${projectSlug}:${threadId}`}
            projectSlug={projectSlug}
            threadId={threadId}
            initialMessages={initialMessages}
            workflowId={workflowId}
            instanceAdmin={instanceAdmin}
            focusTick={focusTick}
            onSwitchToMcp={() => onTabChange("mcp")}
            onMessagesSaved={handleMessagesSaved}
          />
        ) : (
          <div className="flex flex-1 items-center justify-center p-6">
            <InlineLoader variant="matrix" size={18} color="var(--primary)" label="Loading chats" />
          </div>
        )
      ) : (
        <McpPromptPane
          projectSlug={projectSlug}
          canCreateKey={canCreateKey}
          workflowId={workflowId}
          onCreated={onKeyCreated}
        />
      )}
    </>
  );

  if (isMobile) {
    if (!mobileOpen) return null;
    return (
      <Drawer open onOpenChange={(next) => !next && onClose()}>
        <DrawerContent showCloseButton={false} className="flex h-[82svh] flex-col overflow-hidden">
          <DrawerTitle className="sr-only">{m.buildai_title()}</DrawerTitle>
          {body}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <aside
      aria-label={m.buildai_title()}
      aria-hidden={!desktopOpen}
      inert={!desktopOpen}
      className={`relative hidden md:flex md:sticky md:top-0 md:h-svh md:max-w-full md:shrink-0 md:overflow-hidden md:bg-card motion-reduce:transition-none ${dragging || !animate ? "" : "md:transition-[width] md:duration-200 md:[transition-timing-function:cubic-bezier(0.23,1,0.32,1)]"} ${desktopOpen ? "md:border-l" : "md:border-l-0"}`}
      style={{ width: desktopOpen ? width : 0 }}
    >
      {desktopOpen && !isMobile && (
        <div
          role="slider"
          aria-orientation="vertical"
          aria-label="Resize chat panel"
          aria-valuenow={width}
          aria-valuemin={MIN_AI_WIDTH}
          aria-valuemax={MAX_AI_WIDTH}
          tabIndex={0}
          onPointerDown={onResizePointerDown}
          onKeyDown={onResizeKeyDown}
          className={`absolute inset-y-0 left-0 z-20 hidden w-1.5 cursor-col-resize touch-none select-none md:block ${dragging ? "bg-primary/40" : "hover:bg-primary/30 focus-visible:bg-primary/40"}`}
        />
      )}
      <div
        className={`flex h-full min-h-0 w-full min-w-0 shrink-0 flex-col overflow-hidden ${animate ? "transition-opacity duration-150 ease-out" : ""} motion-reduce:transition-none ${desktopOpen ? "opacity-100" : "opacity-0"}`}
        style={{ width: desktopOpen ? width : 0 }}
      >
        {body}
      </div>
    </aside>
  );
}
