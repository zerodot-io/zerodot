// SPDX-License-Identifier: AGPL-3.0-only

import {
  addEdge,
  Background,
  type Connection,
  ControlButton,
  Controls,
  type Edge,
  type FinalConnectionState,
  MiniMap,
  ReactFlow,
  type ReactFlowInstance,
  useEdgesState,
  useNodesState,
  useOnViewportChange,
  useStore,
  type Viewport,
} from "@xyflow/react";
import type { Graph } from "@zerodot/engine";
import {
  inputPortsOf,
  isBackEdge,
  isTriggerType,
  outputPortsOf,
  SUPPLY_OUT_PORT,
  SUPPLY_PORT_PREFIX,
  type SupplyPort,
  suppliesOf,
  supplyModeConfig,
  supplyPortsOf,
  TOOL_KIND,
} from "@zerodot/engine";
import { catalog, registry } from "@zerodot/nodes";
import type { RunEvent } from "@zerodot/queue";
import {
  Button,
  Combobox,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  FieldDescription,
  FieldLabel,
  Input,
  Logo,
  LogoMark,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  Switch,
  Textarea,
  Tooltip,
  toast,
} from "@zerodot/ui";
import "@xyflow/react/dist/style.css";
import {
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  CheckListIcon,
  Clock01Icon,
  Copy01Icon,
  Delete02Icon,
  Download01Icon,
  FlashIcon,
  FolderTransferIcon,
  FullScreenIcon,
  MagicWand01Icon,
  MinusSignIcon,
  PlayIcon,
  PlusSignIcon,
  Rocket01Icon,
  Settings02Icon,
  Share08Icon,
  StopIcon,
  WorkflowSquare10Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link, useRouter } from "@tanstack/react-router";
import {
  type CatalogNode,
  convertExternalWorkflow,
  copySettings,
  fieldsOfSchema,
  isExternalWorkflow,
  missedNote,
  PENDING_NOTE,
  templateApiUrl,
  workflowOfTemplate,
} from "@zerodot/server/external-workflow";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  catalogByType,
  copyGraph,
  graphJson,
  isSupplyFlowEdge,
  type NodeRunStatus,
  newNode,
  parseGraph,
  pasteGraph,
  placeGraph,
  portHandle,
  supplyPortX,
  toFlow,
  toGraph,
  uniqueName,
  type ZerodotFlowNode,
} from "../../lib/flow";
import { m } from "../../lib/i18n";
import type { Json } from "../../lib/json";
import { createKeyedStore } from "../../lib/keyed-store";
import {
  arrangeNodes,
  LOOP_PLACEHOLDER_DY,
  NEXT_NODE_DX,
  NEXT_NODE_DY,
  SUPPLY_GAP,
} from "../../lib/layout";
import { useShallowStable, useStableCallback } from "../../lib/use-stable";
import {
  cancelTestRunFn,
  catalogNodesFn,
  exportWorkflowFn,
  getWorkflowFn,
  linkTestRunFn,
  listenForTestEventFn,
  publishFn,
  renameWorkflowFn,
  saveDraftFn,
  setActiveFn,
  setWorkflowTimezoneFn,
  startTestRunFn,
  stopListeningFn,
  takeTestEventFn,
  testWebhookUrlFn,
  updateWorkflowSettingsFn,
} from "../../server/fns";
import { CopyDialog } from "../copy-dialog";
import type { SavedCredential } from "../credential-dialog";
import {
  CredentialsContext,
  InputDataContext,
  NodeNamesContext,
  NodeOutputsContext,
  ResumeNamesContext,
  type VariableHint,
  VariablesContext,
} from "../expression-input";
import { FlowReveal } from "../flow-reveal";
import { MoveDialog, type MoveTarget } from "../move-dialog";
import { NodeIcon } from "../node-icon";
import { AvailableNodePackages } from "../node-packages";
import { useProjectSidebar } from "../project-sidebar-context";
import type { TableHint } from "../schema-form";
import { ShareDialog } from "../share-dialog";
import { TimezoneSelect } from "../timezone-select";
import { NodeDialog, type NodeIO } from "./node-dialog";
import { PasteImportPopup, type PasteReport } from "./paste-import-popup";
import { RunsSheet } from "./runs-sheet";
import { VersionHistory } from "./version-history";
import { EDGE_COLOR, ZerodotConnectionLine, ZerodotEdge } from "./zerodot-edge";
import {
  EdgeCountContext,
  EditorActionsContext,
  NodeStatusContext,
  ZerodotNode,
} from "./zerodot-node";

const nodeTypes = { zerodot: ZerodotNode };
/** Nodes that the tool port list shows with its supply nodes, at the top. */
const RECOMMENDED_TOOLS = new Set(["http.request"]);
const edgeTypes = { zerodot: ZerodotEdge };
const DEFAULT_EDGE_OPTIONS = {
  type: "zerodot",
  style: { strokeWidth: 1.25, stroke: EDGE_COLOR },
};
const FIT_VIEW_OPTIONS = { minZoom: 1.307, maxZoom: 1.307, padding: 0.3 };
const PRO_OPTIONS = { hideAttribution: true };
const PAN_ON_DRAG = [1, 2];
const PAN_ACTIVATION_KEYS = ["Space", "Meta", "Control"];
const EVENT_TYPES: RunEvent["type"][] = [
  "run.started",
  "run.waiting",
  "node.started",
  "node.waiting",
  "node.succeeded",
  "node.failed",
  "node.skipped",
  "supply.used",
  "run.finished",
];

type WorkflowSettingsPatch = {
  description?: string | null;
  tags?: string[];
  timeoutSeconds?: number | null;
  saveSuccessData?: boolean;
  saveFailureData?: boolean;
  errorWorkflowId?: string | null;
  autoRetryMax?: number;
  autoRetryBackoffMs?: number;
};

type Workflow = {
  id: string;
  name: string;
  active: boolean;
  published: boolean;
  publishedGraph: Json | null;
  draftGraph: Json;
  timezone: string | null;
  description: string | null;
  tags: string[];
  timeoutSeconds: number | null;
  saveSuccessData: boolean;
  saveFailureData: boolean;
  errorWorkflowId: string | null;
  autoRetryMax: number;
  autoRetryBackoffMs: number;
  projectTimezone: string | null;
  triggers: { nodeId: string; type: string; url: string | null }[];
};

type CatalogEntry = (typeof catalog)[number];
/** A row of the Add node list: one node, or one app that holds several nodes. */
type AddRow =
  | {
      kind: "node";
      key: string;
      entry: CatalogEntry;
      /** An action of the node, shown in the app view: its name and the config that it sets. */
      action?: { label: string; config: Record<string, unknown> };
    }
  | { kind: "app"; key: string; app: string; entries: CatalogEntry[] };

/** App of a node in the Add node list. A node with actions is its own app. */
const appOf = (entry: { app?: string; label: string; actions?: unknown[] }) =>
  entry.app ?? (entry.actions?.length ? entry.label : undefined);

const MANUAL_TYPE = "trigger.manual";
const isWebhookType = (type: string) => type === "trigger.webhook";

/** What the Add node search reads of a node: name, text, and type, but not the actions. */
const nodeText = (entry: { label: string; description?: string; type: string }) =>
  `${entry.label} ${entry.description ?? ""} ${entry.type}`.toLowerCase();

/** The same, with the app, the category, and the action names. */
const searchText = (entry: {
  label: string;
  description?: string;
  type: string;
  app?: string;
  category: string;
  actions?: { label: string }[];
}) =>
  `${nodeText(entry)} ${entry.app ?? ""} ${entry.category} ${(entry.actions ?? [])
    .map((action) => action.label)
    .join(" ")}`.toLowerCase();

const NO_ERROR_WORKFLOW = "__none";

/**
 * The kind that a node gives from its supply handle with this config: its supply kind, or the tool
 * kind when it can run as a tool. Undefined for another handle.
 */
const supplyOutKind = (
  entry: CatalogEntry,
  config: Record<string, unknown>,
  handle: string | null | undefined,
) => {
  if (handle !== SUPPLY_OUT_PORT) return undefined;
  return suppliesOf(entry, config) ?? (entry.usableAsTool ? TOOL_KIND : undefined);
};

/** A trigger that registers its test address at a service, so a person does not call the address. */
const hasServiceTest = (type: string) => catalogByType.get(type)?.webhookTest !== undefined;

/** Show a message as a toast with an icon. A null message does nothing. */
type Pasted = { nodes: ZerodotFlowNode[]; edges: Edge[]; report?: PasteReport };

/** A workflow from another tool in clipboard text, or undefined when the text is not one. */
function externalWorkflowIn(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return isExternalWorkflow(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The default config of an installed node type, as a copy. */
function defaultConfigOf(type: string): Record<string, unknown> | undefined {
  const config = catalogByType.get(type)?.defaultConfig;
  return typeof config === "object" && config !== null
    ? structuredClone(config as Record<string, unknown>)
    : undefined;
}

/** The config fields of an installed node type. */
function fieldsOf(type: string) {
  const entry = catalogByType.get(type);
  return entry ? fieldsOfSchema(entry.configSchema) : undefined;
}

/**
 * Reads a template page link from the browser and gives its workflow, converted. The server does
 * not fetch it, so a link cannot reach the private network of the server.
 */
async function fetchTemplate(apiUrl: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(apiUrl, { credentials: "omit" });
  } catch {
    throw new Error(m.paste_link_unreachable());
  }
  if (!response.ok) throw new Error(m.paste_link_status({ status: response.status }));
  const body: unknown = await response.json().catch(() => null);
  return workflowOfTemplate(body);
}

/**
 * A workflow of another tool, converted and placed to the right of the `existing` nodes. Its app
 * nodes are matched by name against the installed nodes and the catalog.
 */
async function placeExternal(
  value: unknown,
  existing: () => ZerodotFlowNode[],
): Promise<Pasted | null> {
  // Without the catalog, only installed nodes match. The others become No Operation nodes.
  const available: CatalogNode[] = await catalogNodesFn().catch(() => []);
  const installed = [...catalogByType.values()].map((entry) => ({
    type: entry.type,
    label: entry.label,
  }));
  const converted = convertExternalWorkflow(value, {
    defaultConfig: defaultConfigOf,
    nodes: [...installed, ...available],
    fields: fieldsOf,
  });
  if (!converted) return null;
  return placeConverted(converted, existing());
}

function placeConverted(
  converted: NonNullable<ReturnType<typeof convertExternalWorkflow>>,
  existing: ZerodotFlowNode[],
): Pasted {
  const right = Math.max(...existing.map((n) => n.position.x + (n.measured?.width ?? 200)));
  const top = Math.min(...existing.map((n) => n.position.y));
  const shift = existing.length > 0 ? { x: right + 120, y: top } : { x: 40, y: 120 };
  const placed = placeGraph(converted.graph, existing, shift);
  const missing = [...new Set(converted.graph.nodes.map((n) => n.type))]
    .filter((type) => !catalogByType.has(type))
    .sort();
  return {
    ...placed,
    report: {
      count: converted.graph.nodes.length,
      checks: converted.checks.length,
      placeholders: converted.placeholders,
      missing,
    },
  };
}

function setMessage(message: string | null, kind: "error" | "success" | "info" = "info") {
  if (!message) return;
  if (kind === "error") toast.error(message);
  else if (kind === "success") toast.success(message);
  else toast.info(message);
}

const LOOP_TYPE = "flow.loop";
const NOOP_TYPE = "flow.noop";

const MAP_HIDE_DELAY = 1000;
const MAP_FADE = 300;
/** A pan or zoom smaller than this many pixels does not show the map. */
const MAP_MOVE_THRESHOLD = 2;

/**
 * The minimap shows while the user pans or zooms, then fades out. It is mounted only
 * while shown and while it fades out.
 * useOnViewportChange gives no event, so it cannot tell a user move from fit view or the
 * zoom buttons. Pointer and wheel listeners on the canvas set a flag. onStart uses the flag.
 */
function AutoMiniMap() {
  const domNode = useStore((state) => state.domNode);
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const gesture = useRef(false);
  const active = useRef(false);
  const shown = useRef(false);
  const start = useRef<Viewport | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const unmountTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const frame = useRef(0);

  useEffect(
    () => () => {
      clearTimeout(hideTimer.current);
      clearTimeout(unmountTimer.current);
      clearTimeout(wheelTimer.current);
      cancelAnimationFrame(frame.current);
    },
    [],
  );

  useEffect(() => {
    if (!domNode) return;
    const onPointerDown = (event: PointerEvent) => {
      // Controls and the minimap are not the canvas.
      if (event.target instanceof Element && event.target.closest(".react-flow__panel")) return;
      gesture.current = true;
    };
    const onPointerEnd = () => {
      gesture.current = false;
    };
    const onWheel = () => {
      gesture.current = true;
      clearTimeout(wheelTimer.current);
      wheelTimer.current = setTimeout(() => {
        gesture.current = false;
      }, 300);
    };
    domNode.addEventListener("pointerdown", onPointerDown, { capture: true });
    domNode.addEventListener("wheel", onWheel, { capture: true, passive: true });
    window.addEventListener("pointerup", onPointerEnd);
    window.addEventListener("pointercancel", onPointerEnd);
    // A lost pointerup (context menu, window blur) must not leave the flag stuck.
    window.addEventListener("blur", onPointerEnd);
    window.addEventListener("contextmenu", onPointerEnd);
    return () => {
      domNode.removeEventListener("pointerdown", onPointerDown, { capture: true });
      domNode.removeEventListener("wheel", onWheel, { capture: true });
      window.removeEventListener("pointerup", onPointerEnd);
      window.removeEventListener("pointercancel", onPointerEnd);
      window.removeEventListener("blur", onPointerEnd);
      window.removeEventListener("contextmenu", onPointerEnd);
    };
  }, [domNode]);

  const show = useCallback(() => {
    // The map is hidden below the md breakpoint. Skip all the work there.
    if (!window.matchMedia("(min-width: 768px)").matches) return;
    clearTimeout(hideTimer.current);
    clearTimeout(unmountTimer.current);
    if (shown.current) return;
    shown.current = true;
    setMounted(true);
    // Fade in from the first painted frame of the mounted map.
    frame.current = requestAnimationFrame(() => setVisible(true));
  }, []);

  useOnViewportChange({
    onStart: (viewport) => {
      if (!gesture.current) return;
      active.current = true;
      start.current = viewport;
    },
    onChange: (viewport) => {
      const from = start.current;
      if (!active.current || !from) return;
      if (
        Math.abs(viewport.x - from.x) > MAP_MOVE_THRESHOLD ||
        Math.abs(viewport.y - from.y) > MAP_MOVE_THRESHOLD ||
        viewport.zoom !== from.zoom
      ) {
        show();
      }
    },
    onEnd: () => {
      if (!active.current) return;
      active.current = false;
      gesture.current = false;
      start.current = null;
      if (!shown.current) return;
      clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(() => {
        shown.current = false;
        setVisible(false);
        unmountTimer.current = setTimeout(() => setMounted(false), MAP_FADE);
      }, MAP_HIDE_DELAY);
    },
  });

  if (!mounted) return null;
  return (
    <MiniMap
      pannable={false}
      zoomable={false}
      position="bottom-left"
      aria-hidden={!visible}
      nodeColor="color-mix(in oklch, var(--foreground) 25%, transparent)"
      nodeStrokeColor="transparent"
      nodeBorderRadius={2}
      maskColor="color-mix(in oklch, var(--foreground) 12%, transparent)"
      maskStrokeColor="color-mix(in oklch, var(--primary) 70%, transparent)"
      maskStrokeWidth={1.5}
      // The left margin clears the zoom buttons (15px panel margin, 26px buttons with border-box) and adds an 8px gap.
      style={{ width: 160, height: 110, marginLeft: 49 }}
      className={`rounded-md! border! border-border! bg-card! max-md:hidden! motion-reduce:transition-none ${
        visible
          ? "opacity-100 transition-opacity duration-150"
          : "pointer-events-none opacity-0 transition-opacity duration-300"
      }`}
    />
  );
}

export function Editor({
  projectSlug,
  workflow,
  credentials: initialCredentials,
  variables,
  tables,
  otherWorkflows,
  moveTargets,
}: {
  moveTargets: MoveTarget[];
  otherWorkflows: { id: string; name: string }[];
  tables: TableHint[];
  projectSlug: string;
  workflow: Workflow;
  credentials: SavedCredential[];
  variables: VariableHint[];
}) {
  const [credentials, setCredentials] = useState(initialCredentials);
  const { sidebarHidden, openAbout, openBuildWithAi, setActiveWorkflowId } = useProjectSidebar();
  const router = useRouter();
  const initial = useMemo(() => toFlow(parseGraph(workflow.draftGraph)), [workflow.draftGraph]);
  const [nodes, setNodes, onNodesChange] = useNodesState<ZerodotFlowNode>(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initial.edges);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    setActiveWorkflowId(workflow.id);
    return () => setActiveWorkflowId(undefined);
  }, [workflow.id, setActiveWorkflowId]);
  const flowRef = useRef<ReactFlowInstance<ZerodotFlowNode, Edge> | null>(null);
  const fit = useCallback(() => {
    flowRef.current?.fitView({ minZoom: 1.307, maxZoom: 1.307, padding: 0.3, duration: 300 });
  }, []);
  const arrangeAndFit = useCallback(() => {
    const from = new Map(nodes.map((n) => [n.id, n.position]));
    const target = arrangeNodes(nodes, edges);
    const duration = 300;
    const start = performance.now();
    // Slide each node to its place, then fit. The view does not move while the nodes slide.
    const step = (now: number) => {
      const t = Math.min((now - start) / duration, 1);
      const e = 1 - (1 - t) ** 3;
      setNodes(
        target.map((n) => {
          const p = from.get(n.id) ?? n.position;
          return {
            ...n,
            position: {
              x: p.x + (n.position.x - p.x) * e,
              y: p.y + (n.position.y - p.y) * e,
            },
          };
        }),
      );
      if (t < 1) requestAnimationFrame(step);
      else fit();
    };
    requestAnimationFrame(step);
  }, [nodes, edges, setNodes, fit]);
  // The live events call the newest arrange, with the nodes of now.
  const arrangeRef = useRef(arrangeAndFit);
  arrangeRef.current = arrangeAndFit;
  const [timezone, setTimezone] = useState(workflow.timezone ?? "");
  const defaultTimezone = timezone || workflow.projectTimezone || "UTC";
  const [description, setDescription] = useState(workflow.description ?? "");
  const [tags, setTags] = useState(workflow.tags.join(", "));
  const [timeout, setTimeoutSeconds] = useState(workflow.timeoutSeconds?.toString() ?? "");
  const [saveSuccessData, setSaveSuccessData] = useState(workflow.saveSuccessData);
  const [saveFailureData, setSaveFailureData] = useState(workflow.saveFailureData);
  const [errorWorkflowId, setErrorWorkflowId] = useState(workflow.errorWorkflowId ?? "");
  const [autoRetryMax, setAutoRetryMax] = useState(workflow.autoRetryMax.toString());
  const [autoRetryWait, setAutoRetryWait] = useState(
    (workflow.autoRetryBackoffMs / 1000).toString(),
  );
  /** What the server holds, so a blur without a change sends nothing. */
  const saved = useRef({
    autoRetryMax: workflow.autoRetryMax,
    autoRetryBackoffMs: workflow.autoRetryBackoffMs,
    description: workflow.description ?? "",
    tags: workflow.tags,
    timeoutSeconds: workflow.timeoutSeconds,
  });
  const [addOpen, setAddOpen] = useState(false);
  const [pasteReport, setPasteReport] = useState<PasteReport | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [runsOpen, setRunsOpen] = useState(false);
  const [canvasEl, setCanvasEl] = useState<HTMLElement | null>(null);
  const [addQuery, setAddQuery] = useState("");
  /** Goes up when a package was installed, so the list reads the catalog again. */
  const [catalogTick, setCatalogTick] = useState(0);
  /** The app whose nodes the Add node list shows. Null: the list of all nodes and apps. */
  const [addApp, setAddApp] = useState<string | null>(null);
  /** The edge that gets the new node. Without it, the node goes on the canvas alone. */
  const [insertEdgeId, setInsertEdgeId] = useState<string | null>(null);
  /** The output port that gets the new node. */
  const [addFrom, setAddFrom] = useState<{ nodeId: string; port: string } | null>(null);
  /** The supply port that gets the new node. The Add node list shows its kind only. */
  const [addSupply, setAddSupply] = useState<{ nodeId: string; port: SupplyPort } | null>(null);
  /** The input port that gets the new node: the new node goes before it. */
  const [addBefore, setAddBefore] = useState<{ nodeId: string; port: string } | null>(null);
  /** A supply node that needs a parent. The Add node list shows the nodes that take its kind. */
  const [addConsumer, setAddConsumer] = useState<{ nodeId: string; kind: string } | null>(null);
  /** Where a drag from a port ended on the empty canvas. The new node goes there. */
  const [addAt, setAddAt] = useState<{ x: number; y: number } | null>(null);
  const [statuses, setStatuses] = useState<Record<string, NodeRunStatus>>({});
  const [ios, setIos] = useState<Record<string, NodeIO>>({});
  /** When each node started running, for computing execution time. */
  const nodeStartTimes = useRef<Record<string, number>>({});
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [name, setName] = useState(workflow.name);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [triggerInput, setTriggerInput] = useState("{}");
  const [runId, setRunId] = useState<string | null>(null);
  const [runStatus, setRunStatus] = useState<string | null>(null);
  const [active, setActive] = useState(workflow.active);
  const source = useRef<EventSource | null>(null);
  /** True while this editor starts its own run. A run.started that comes in then is not external. */
  const starting = useRef(false);
  /** Runs that this editor started itself. */
  const ownRuns = useRef(new Set<string>());
  /** A test run that came from the API. It shows next to the save state. */
  const [apiNote, setApiNote] = useState<"run" | null>(null);
  /**
   * An AI agent works on this workflow through an API key, or waits for the user to install a node
   * or add a credential. The server tells it. With no news for a time, it goes.
   */
  const [agent, setAgent] = useState<"working" | "waiting" | null>(null);
  const agentTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const agentLabel =
    agent === "waiting"
      ? m.editor_ai_waiting()
      : apiNote === "run"
        ? m.editor_test_run_from_api()
        : agent === "working"
          ? m.editor_ai_working()
          : null;
  // The indicator keeps its last text while it fades out.
  const lastAgentLabel = useRef(m.editor_ai_working());
  if (agentLabel) lastAgentLabel.current = agentLabel;
  const shownLabel = agentLabel ?? lastAgentLabel.current;
  const markAgent = useCallback((state: "working" | "waiting") => {
    setAgent(state);
    clearTimeout(agentTimer.current);
    // A wait lasts up to 55 seconds, and the agent asks again.
    agentTimer.current = setTimeout(() => setAgent(null), state === "waiting" ? 65_000 : 15_000);
  }, []);
  const [testUrls, setTestUrls] = useState<Record<string, string>>({});
  /** The trigger node that waits for a test event. */
  const [listeningId, setListeningId] = useState<string | null>(null);

  // Items on each edge: the output of its source node, if the node sent it out of that port.
  const edgeCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const edge of edges) {
      const io = ios[edge.source];
      if (io?.output === undefined) continue;
      if (edge.sourceHandle && io.port && edge.sourceHandle !== io.port) continue;
      counts[edge.id] = Array.isArray(io.output) ? io.output.length : 1;
    }
    return counts;
  }, [edges, ios]);

  const graph: Graph = useMemo(() => toGraph(nodes, edges), [nodes, edges]);
  // The same string as JSON.stringify(graph). A drag does not stringify unchanged nodes again.
  const json = useMemo(() => graphJson(nodes, edges), [nodes, edges]);
  const graphRef = useRef(graph);
  graphRef.current = graph;
  const jsonRef = useRef(json);
  jsonRef.current = json;

  // Publish stays off while the canvas equals the published version.
  const [publishedJson, setPublishedJson] = useState(
    workflow.publishedGraph ? JSON.stringify(parseGraph(workflow.publishedGraph)) : null,
  );
  useEffect(() => {
    setPublishedJson(
      workflow.publishedGraph ? JSON.stringify(parseGraph(workflow.publishedGraph)) : null,
    );
  }, [workflow.publishedGraph]);
  const hasChanges = publishedJson === null || json !== publishedJson;

  // Autosave the draft. Selection and size changes do not change the graph JSON.
  const lastSaved = useRef(JSON.stringify(parseGraph(workflow.draftGraph)));
  // One save at a time. A save that starts before the last one ends would send an old base.
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const afterSaves = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const run = saving.current.then(task);
    saving.current = run.catch(() => undefined);
    return run;
  }, []);
  useEffect(() => {
    if (json === lastSaved.current) return;
    // The graph of this render. It has the same JSON as the string above.
    const graph = graphRef.current;
    // A node type this server does not have (a package that did not load) has no ports on the
    // canvas, so its edges can get lost. Save nothing until the type is back.
    const unknown = [
      ...new Set(graph.nodes.map((n) => n.type).filter((type) => !catalogByType.has(type))),
    ];
    if (unknown.length > 0) {
      setSaveState("error");
      setMessage(m.editor_unknown_types({ types: unknown.join(", ") }), "error");
      return;
    }
    setSaveState("saving");
    const timer = setTimeout(async () => {
      try {
        await afterSaves(async () => {
          if (json === lastSaved.current) return;
          await saveDraftFn({
            data: { projectSlug, workflowId: workflow.id, graph, base: lastSaved.current },
          });
          lastSaved.current = json;
        });
        setSaveState("saved");
        setMessage(null);
      } catch (error) {
        setSaveState("error");
        setMessage(error instanceof Error ? error.message : m.editor_save_failed(), "error");
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [json, projectSlug, workflow.id, afterSaves]);

  useEffect(
    () => () => {
      source.current?.close();
      clearTimeout(agentTimer.current);
    },
    [],
  );

  // Fit when the new nodes have a size. Before that, fitView does not see them.
  const fitAfterLoad = useRef(false);
  useEffect(() => {
    if (!fitAfterLoad.current || nodes.length === 0) return;
    if (!nodes.every((n) => n.measured?.width)) return;
    fitAfterLoad.current = false;
    flowRef.current?.fitView({ padding: 0.3, maxZoom: 1.307, duration: 300 });
  }, [nodes]);

  // An AI client edits the draft through the API. Show the new draft on the canvas at once.
  // Unsaved edits of the user win, so the canvas does not jump under their hands.
  useEffect(() => {
    let closed = false;
    let events: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let delay = 1000;

    /** Load the draft from the server and show it. True when the canvas changed. */
    async function loadDraft(): Promise<boolean> {
      if (jsonRef.current !== lastSaved.current) return false;
      const fresh = await getWorkflowFn({ data: { projectSlug, workflowId: workflow.id } });
      const next = parseGraph(fresh.draftGraph);
      const json = JSON.stringify(next);
      if (closed || json === lastSaved.current) return false;
      if (jsonRef.current !== lastSaved.current) return false;
      const flow = toFlow(next);
      // An agent adds nodes out of view. When it adds a node, show all of them.
      const known = new Set(graphRef.current.nodes.map((n) => n.id));
      const added = next.nodes.some((n) => !known.has(n.id));
      lastSaved.current = json;
      setNodes(flow.nodes);
      setEdges(flow.edges);
      if (added) fitAfterLoad.current = true;
      return true;
    }

    // The browser stops for good when the server answers a reconnect with an error, for example
    // while the server restarts. Then connect again, with a longer wait each time.
    function connect(again: boolean) {
      if (closed) return;
      const source = new EventSource(`/api/p/${projectSlug}/events?since=now`);
      events = source;
      source.addEventListener("open", () => {
        delay = 1000;
        // Changes made while the connection was down sent no event. Load them now.
        if (again) loadDraft().catch(() => {});
      });
      source.addEventListener("error", () => {
        if (source.readyState !== EventSource.CLOSED || closed) return;
        retry = setTimeout(() => connect(true), delay);
        delay = Math.min(delay * 2, 10_000);
      });
      source.addEventListener("workflow.draft", async (event) => {
        const data = JSON.parse((event as MessageEvent<string>).data) as { workflowId: string };
        if (data.workflowId !== workflow.id) return;
        try {
          if (await loadDraft()) markAgent("working");
        } catch {
          // The next event tries again.
        }
      });
      source.addEventListener("workflow.agent", (event) => {
        const data = JSON.parse((event as MessageEvent<string>).data) as {
          workflowId: string;
          state: "working" | "waiting";
        };
        if (data.workflowId === workflow.id) markAgent(data.state);
      });
      // An agent asks for a clean layout when its build is done. Wait a moment, so the nodes of
      // a draft that just came in have their size.
      source.addEventListener("workflow.arrange", (event) => {
        const data = JSON.parse((event as MessageEvent<string>).data) as { workflowId: string };
        if (data.workflowId !== workflow.id) return;
        setTimeout(() => {
          if (!closed) arrangeRef.current();
        }, 400);
      });
      // A test run that the API starts. Show it live, as the run of the user.
      source.addEventListener("run.started", (event) => {
        const data = JSON.parse((event as MessageEvent<string>).data) as Extract<
          RunEvent,
          { type: "run.started" }
        >;
        watchExternalRunRef.current(data);
      });
    }

    connect(false);
    return () => {
      closed = true;
      clearTimeout(retry);
      events?.close();
    };
  }, [projectSlug, workflow.id, setNodes, setEdges, markAgent]);

  // Select all, copy, and paste work on the canvas, not while the user types or a dialog is open.
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  nodesRef.current = nodes;
  edgesRef.current = edges;
  useEffect(() => {
    const typing = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
    const busy = (target: EventTarget | null) =>
      typing(target) ||
      document.querySelector('[role="dialog"]') !== null ||
      (window.getSelection()?.toString() ?? "") !== "";

    const onKeyDown = (event: KeyboardEvent) => {
      // Tab only opens the add node sheet. It never moves focus, except in fields and dialogs.
      if (event.key === "Tab") {
        if (typing(event.target) || document.querySelector('[role="dialog"]') !== null) return;
        event.preventDefault();
        if (!event.shiftKey && !event.altKey) setAddOpen(true);
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "a") return;
      if (busy(event.target)) return;
      event.preventDefault();
      setNodes((all) => all.map((n) => ({ ...n, selected: true })));
      setEdges((all) => all.map((e) => ({ ...e, selected: true })));
    };
    const onCopy = (event: ClipboardEvent) => {
      if (busy(event.target)) return;
      const text = copyGraph(nodesRef.current, edgesRef.current);
      if (!text) return;
      event.preventDefault();
      event.clipboardData?.setData("text/plain", text);
    };
    const add = (pasted: Pasted) => {
      setNodes((all) => [...all.map((n) => ({ ...n, selected: false })), ...pasted.nodes]);
      setEdges((all) => [...all.map((e) => ({ ...e, selected: false })), ...pasted.edges]);
      if (pasted.report) {
        setPasteReport(pasted.report);
        // Wait until React Flow has measured the new nodes.
        setTimeout(
          () => flowRef.current?.fitView({ padding: 0.2, maxZoom: 1, duration: 300 }),
          100,
        );
      }
    };
    const onPaste = (event: ClipboardEvent) => {
      if (busy(event.target)) return;
      const text = event.clipboardData?.getData("text/plain") ?? "";
      const pasted = pasteGraph(text, nodesRef.current);
      if (pasted) {
        event.preventDefault();
        add(pasted);
        return;
      }
      // A workflow from another tool, or a link to a template page.
      const value = externalWorkflowIn(text);
      const apiUrl = value === undefined ? templateApiUrl(text) : null;
      if (value === undefined && !apiUrl) return;
      event.preventDefault();
      if (apiUrl) setMessage(m.paste_link_reading());
      (async () => {
        const raw = apiUrl ? await fetchTemplate(apiUrl) : value;
        const placed = await placeExternal(raw, () => nodesRef.current);
        if (!placed) throw new Error(m.paste_link_no_workflow());
        add(placed);
      })().catch((error: unknown) =>
        setMessage(error instanceof Error ? error.message : m.paste_link_no_workflow(), "error"),
      );
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("copy", onCopy);
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("paste", onPaste);
    };
  }, [setNodes, setEdges]);

  /** A package of a pasted workflow is installed: draw its nodes again, with their ports. */
  const onPastePackageInstalled = useCallback(() => {
    setPasteReport(
      (report) =>
        report && { ...report, missing: report.missing.filter((type) => !catalogByType.has(type)) },
    );
    // A pasted node of the package gets the original settings that have the names of its fields.
    setNodes((all) =>
      all.map((n) => {
        const g = n.data.graphNode;
        const fields = fieldsOf(g.type);
        if (!g.source || !fields || !g.notes?.includes(PENDING_NOTE)) {
          return { ...n, data: { ...n.data } };
        }
        const copied = copySettings(g.source.params, fields);
        const notes = g.notes
          .replace(PENDING_NOTE, copied.missed.length > 0 ? missedNote(copied.missed) : "")
          .replace(/\n{2,}/g, "\n")
          .trim();
        return {
          ...n,
          data: {
            graphNode: {
              ...g,
              config: { ...defaultConfigOf(g.type), ...copied.config },
              notes: notes || undefined,
            },
          },
        };
      }),
    );
  }, [setNodes]);

  /** The pasted nodes that no installed package gives become No Operation nodes with a note. */
  const applyPastePlaceholders = useCallback(() => {
    const missing = new Set(pasteReport?.missing ?? []);
    const changed = new Set(
      nodesRef.current.filter((n) => missing.has(n.data.graphNode.type)).map((n) => n.id),
    );
    setNodes((all) =>
      all.map((n) => {
        if (!changed.has(n.id)) return n;
        const g = n.data.graphNode;
        const note = m.paste_import_placeholder_note({ type: g.type });
        return {
          ...n,
          data: {
            graphNode: {
              ...g,
              type: "flow.noop",
              config: {},
              credentialId: null,
              notes: g.notes ? `${note}\n${g.notes}` : note,
              notesInFlow: true,
            },
          },
        };
      }),
    );
    // A No Operation node has one input and one output, and no supply ports.
    setEdges((all) =>
      all.filter(
        (e) =>
          !(changed.has(e.source) && (e.sourceHandle ?? "out") !== "out") &&
          !(changed.has(e.target) && (e.targetHandle ?? "in") !== "in"),
      ),
    );
    setPasteReport(
      (report) =>
        report && { ...report, missing: [], placeholders: report.placeholders + changed.size },
    );
  }, [pasteReport, setNodes, setEdges]);

  const selected = nodes.find((n) => n.id === openId) ?? null;
  /** A workflow can have many triggers, or none. Another workflow can start it. */
  const hasTrigger = nodes.some((n) => isTriggerType(n.data.graphNode.type));

  const onConnect = useCallback(
    (connection: Connection) =>
      setEdges((current) =>
        addEdge(
          {
            ...connection,
            sourceHandle: portHandle(connection.sourceHandle),
            targetHandle: portHandle(connection.targetHandle),
            type: "zerodot",
          },
          current,
        ),
      ),
    [setEdges],
  );

  const isValidConnection = useCallback(
    (raw: Connection | Edge) => {
      const connection = {
        ...raw,
        sourceHandle: portHandle(raw.sourceHandle),
        targetHandle: portHandle(raw.targetHandle),
      };
      const sourceNode = nodes.find((n) => n.id === connection.source);
      const sourceEntry = sourceNode && catalogByType.get(sourceNode.data.graphNode.type);
      const supplies =
        sourceNode && sourceEntry
          ? supplyOutKind(sourceEntry, sourceNode.data.graphNode.config, connection.sourceHandle)
          : undefined;
      // A supply node connects only to a supply port of its kind.
      if (supplies !== undefined || isSupplyFlowEdge(connection)) {
        const parent = nodes.find((n) => n.id === connection.target);
        const portName = (connection.targetHandle ?? "").slice(SUPPLY_PORT_PREFIX.length);
        const parentEntry = parent && catalogByType.get(parent.data.graphNode.type);
        const port =
          parent && parentEntry
            ? supplyPortsOf(parentEntry, parent.data.graphNode.config).find(
                (p) => p.name === portName,
              )
            : undefined;
        if (
          !port ||
          connection.sourceHandle !== SUPPLY_OUT_PORT ||
          !connection.targetHandle?.startsWith(SUPPLY_PORT_PREFIX) ||
          port.kind !== supplies
        ) {
          return false;
        }
        return (
          port.multiple === true ||
          !edges.some(
            (e) => e.target === connection.target && e.targetHandle === connection.targetHandle,
          )
        );
      }
      // The target port must exist with the config of the node (a Merge node has 2 to 10 inputs).
      const targetNode = nodes.find((n) => n.id === connection.target);
      const targetEntry = targetNode && catalogByType.get(targetNode.data.graphNode.type);
      // A node in a supply mode takes no data.
      if (
        targetNode &&
        targetEntry &&
        suppliesOf(targetEntry, targetNode.data.graphNode.config) !== undefined
      ) {
        return false;
      }
      const targetDefinition = targetNode && registry.get(targetNode.data.graphNode.type);
      if (
        targetNode &&
        targetDefinition &&
        connection.targetHandle &&
        !inputPortsOf(targetDefinition, targetNode.data.graphNode.config).includes(
          connection.targetHandle,
        )
      ) {
        return false;
      }
      // A trigger starts the run, so no edge leads into it.
      const target = nodes.find((n) => n.id === connection.target);
      if (!target || isTriggerType(target.data.graphNode.type)) return false;
      if (registry.get(target.data.graphNode.type)?.join) {
        // A merge node takes one edge on each input.
        const toPort = connection.targetHandle ?? "in";
        return !edges.some(
          (e) => e.target === connection.target && (e.targetHandle ?? "in") === toPort,
        );
      }
      // Other nodes take one forward edge. A loop adds an edge that comes back, and a node can
      // connect to itself (the loop output of Loop Over Items). Join branches with a Merge node.
      const all = [
        ...edges.filter((e) => !isSupplyFlowEdge(e)),
        { id: "new", source: connection.source, target: connection.target },
      ];
      const graphEdges = all.map((e) => ({
        id: e.id,
        from: e.source,
        fromPort: "",
        to: e.target,
        toPort: "",
      }));
      const forward = graphEdges.filter(
        (e) => e.to === connection.target && !isBackEdge(graphEdges, e),
      );
      return forward.length <= 1;
    },
    [nodes, edges],
  );

  /** Add a node. With `from`, place it after that node and connect the two. */

  async function saveSettings(patch: WorkflowSettingsPatch, undo: () => void) {
    try {
      await updateWorkflowSettingsFn({
        data: { projectSlug, workflowId: workflow.id, ...patch },
      });
    } catch {
      undo();
      setMessage(m.editor_save_settings_failed(), "error");
    }
  }

  /** Moves a new node to where a drag from a port ended, when it ended on the canvas. */
  function placeAtDrop(node: ZerodotFlowNode) {
    if (!addAt) return;
    node.position = addAt;
    node.data.graphNode.position = addAt;
  }

  function addNode(
    type: string,
    from?: { nodeId: string; port: string },
    config?: Record<string, unknown>,
  ) {
    const node = newNode(type, nodes, config);
    const parent = from ? nodes.find((n) => n.id === from.nodeId) : undefined;
    // The first node is not a trigger: a Manual trigger starts it, as in n8n.
    const starter =
      nodes.length === 0 && !from && !isTriggerType(type) ? newNode(MANUAL_TYPE, nodes) : null;
    if (starter) {
      starter.data.graphNode.name = m.editor_manual_trigger_name();
      node.position = { x: starter.position.x + NEXT_NODE_DX, y: starter.position.y };
      node.data.graphNode.position = node.position;
    }
    if (parent && from) {
      const entry = catalogByType.get(parent.data.graphNode.type);
      const ports = entry?.ports.out ?? ["out"];
      const index = Math.max(0, ports.indexOf(from.port));
      node.position = {
        x: parent.position.x + NEXT_NODE_DX,
        y: parent.position.y + (index - (ports.length - 1) / 2) * NEXT_NODE_DY,
      };
      node.data.graphNode.position = node.position;
    }
    if (!starter) placeAtDrop(node);
    // A new loop comes with a placeholder node in the loop, wired back to the loop.
    const placeholder = type === LOOP_TYPE ? newNode(NOOP_TYPE, [...nodes, node]) : null;
    if (placeholder) {
      placeholder.data.graphNode.name = uniqueName(
        m.editor_replace_me(),
        [...nodes, node].map((n) => n.data.graphNode.name),
      );
      placeholder.position = {
        x: node.position.x + NEXT_NODE_DX,
        y: node.position.y + LOOP_PLACEHOLDER_DY,
      };
      placeholder.data.graphNode.position = placeholder.position;
    }
    setNodes((current) => [
      ...current.map((n) => ({ ...n, selected: false })),
      ...(starter ? [starter] : []),
      { ...node, selected: true },
      ...(placeholder ? [placeholder] : []),
    ]);
    const edgeId = () => `e_${crypto.randomUUID().slice(0, 8)}`;
    setEdges((current) => [
      ...current,
      ...(starter
        ? [
            {
              id: edgeId(),
              source: starter.id,
              sourceHandle: "out",
              target: node.id,
              targetHandle: catalogByType.get(type)?.ports.in[0] ?? "in",
              type: "zerodot",
            },
          ]
        : []),
      ...(parent && from
        ? [
            {
              id: edgeId(),
              source: from.nodeId,
              sourceHandle: from.port,
              target: node.id,
              targetHandle: catalogByType.get(type)?.ports.in[0] ?? "in",
              type: "zerodot",
            },
          ]
        : []),
      ...(placeholder
        ? [
            {
              id: edgeId(),
              source: node.id,
              sourceHandle: "loop",
              target: placeholder.id,
              targetHandle: "in",
              type: "zerodot",
            },
            {
              id: edgeId(),
              source: placeholder.id,
              sourceHandle: "out",
              target: node.id,
              targetHandle: "in",
              type: "zerodot",
            },
          ]
        : []),
    ]);
  }

  /** Add a node before an input port and connect its first output to it. */
  function addBeforeNode(
    type: string,
    to: { nodeId: string; port: string },
    config?: Record<string, unknown>,
  ) {
    const child = nodes.find((n) => n.id === to.nodeId);
    if (!child) return;
    const node = newNode(type, nodes, config);
    node.position = { x: child.position.x - 220, y: child.position.y };
    node.data.graphNode.position = node.position;
    placeAtDrop(node);
    setNodes((current) => [
      ...current.map((n) => ({ ...n, selected: false })),
      { ...node, selected: true },
    ]);
    setEdges((current) => [
      ...current,
      {
        id: `e_${crypto.randomUUID().slice(0, 8)}`,
        source: node.id,
        sourceHandle: catalogByType.get(type)?.ports.out[0] ?? "out",
        target: to.nodeId,
        targetHandle: to.port,
        type: "zerodot",
      },
    ]);
  }

  /** Add a node above a supply node and connect the supply node to its first port of that kind. */
  function addConsumerNode(
    type: string,
    from: { nodeId: string; kind: string },
    config?: Record<string, unknown>,
  ) {
    const supplier = nodes.find((n) => n.id === from.nodeId);
    const port = catalogByType.get(type)?.supplyPorts?.find((p) => p.kind === from.kind);
    if (!supplier || !port) return;
    const node = newNode(type, nodes, config);
    node.position = { x: supplier.position.x, y: supplier.position.y - 180 };
    node.data.graphNode.position = node.position;
    placeAtDrop(node);
    setNodes((current) => [
      ...current.map((n) => ({ ...n, selected: false })),
      { ...node, selected: true },
    ]);
    setEdges((current) => [
      ...current,
      {
        id: `e_${crypto.randomUUID().slice(0, 8)}`,
        source: from.nodeId,
        sourceHandle: SUPPLY_OUT_PORT,
        target: node.id,
        targetHandle: `${SUPPLY_PORT_PREFIX}${port.name}`,
        type: "zerodot",
      },
    ]);
  }

  /**
   * A drag from a port that ends on the empty canvas opens the Add node list for that port: after
   * an output, before an input, a supply node for a supply port, or a parent for a supply node.
   */
  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
      if (state.isValid || state.toNode || !state.fromNode || !state.fromHandle) return;
      const point = "changedTouches" in event ? event.changedTouches[0] : event;
      if (!point || !flowRef.current) return;
      const nodeId = state.fromNode.id;
      const handle =
        portHandle(state.fromHandle.id) ?? (state.fromHandle.type === "source" ? "out" : "in");
      const graphNode = nodes.find((n) => n.id === nodeId)?.data.graphNode;
      const entry = graphNode && catalogByType.get(graphNode.type);
      if (!entry) return;
      const kind = supplyOutKind(entry, graphNode.config, handle);
      if (kind !== undefined) {
        setAddConsumer({ nodeId, kind });
      } else if (handle.startsWith(SUPPLY_PORT_PREFIX)) {
        const port = entry.supplyPorts?.find((p) => `${SUPPLY_PORT_PREFIX}${p.name}` === handle);
        if (!port) return;
        setAddSupply({ nodeId, port });
      } else if (state.fromHandle.type === "source") {
        setAddFrom({ nodeId, port: handle });
      } else {
        setAddBefore({ nodeId, port: handle });
      }
      setAddAt(flowRef.current.screenToFlowPosition({ x: point.clientX, y: point.clientY }));
      setAddOpen(true);
    },
    [nodes],
  );

  /** Add a supply node under a node and connect it to the supply port. */
  function addSupplyNode(
    type: string,
    to: { nodeId: string; port: SupplyPort },
    config?: Record<string, unknown>,
  ) {
    const parent = nodes.find((n) => n.id === to.nodeId);
    if (!parent) return;
    // A node with supply modes starts in the mode that gives the kind of the port.
    const entry = catalogByType.get(type);
    const mode = entry ? supplyModeConfig(entry, to.port.kind) : undefined;
    const node = newNode(type, nodes, mode ? { ...config, ...mode } : config);
    const parentEntry = catalogByType.get(parent.data.graphNode.type);
    const ports = parentEntry ? supplyPortsOf(parentEntry, parent.data.graphNode.config) : [];
    const index = Math.max(
      0,
      ports.findIndex((p) => p.name === to.port.name),
    );
    const targetHandle = `${SUPPLY_PORT_PREFIX}${to.port.name}`;
    const siblings = edges.filter((e) => e.target === to.nodeId && e.targetHandle === targetHandle);
    // Under the port, and right of the nodes that are already on it. A supply node is 64px wide.
    const parentWidth = parent.measured?.width ?? 240;
    node.position = {
      x:
        parent.position.x +
        parentWidth * supplyPortX(index, ports.length) -
        32 +
        siblings.length * (64 + SUPPLY_GAP),
      y: parent.position.y + 180,
    };
    node.data.graphNode.position = node.position;
    placeAtDrop(node);
    setNodes((current) => [
      ...current.map((n) => ({ ...n, selected: false })),
      { ...node, selected: true },
    ]);
    setEdges((current) => [
      ...current,
      {
        id: `e_${crypto.randomUUID().slice(0, 8)}`,
        source: node.id,
        sourceHandle: SUPPLY_OUT_PORT,
        target: to.nodeId,
        targetHandle,
        type: "zerodot",
      },
    ]);
  }

  /** Add a node in the middle of an edge. The edge becomes two edges. */
  function insertNode(type: string, edgeId: string, config?: Record<string, unknown>) {
    const edge = edges.find((e) => e.id === edgeId);
    const from = nodes.find((n) => n.id === edge?.source);
    const to = nodes.find((n) => n.id === edge?.target);
    if (!edge || !from || !to || isTriggerType(type)) return;
    const node = newNode(type, nodes, config);
    node.position = {
      x: (from.position.x + to.position.x) / 2,
      y: (from.position.y + to.position.y) / 2,
    };
    node.data.graphNode.position = node.position;
    const outPort = catalogByType.get(type)?.ports.out[0] ?? "out";
    const edgeId2 = () => `e_${crypto.randomUUID().slice(0, 8)}`;
    setNodes((current) => [
      ...current.map((n) => ({ ...n, selected: false })),
      { ...node, selected: true },
    ]);
    setEdges((current) => [
      ...current.filter((e) => e.id !== edgeId),
      {
        id: edgeId2(),
        source: edge.source,
        sourceHandle: edge.sourceHandle,
        target: node.id,
        targetHandle: catalogByType.get(type)?.ports.in[0] ?? "in",
        type: "zerodot",
      },
      {
        id: edgeId2(),
        source: node.id,
        sourceHandle: outPort,
        target: edge.target,
        targetHandle: edge.targetHandle,
        type: "zerodot",
      },
    ]);
  }

  /** The inputs of a node that joins several parents, for the input pane of its dialog. */
  const selectedInputPorts = useMemo(() => {
    const graphNode = selected?.data.graphNode;
    const definition = graphNode && registry.get(graphNode.type);
    if (!graphNode || !definition?.join) return null;
    return inputPortsOf(definition, graphNode.config).map((port) => ({
      port,
      connected: edges.some((e) => e.target === graphNode.id && (e.targetHandle ?? "in") === port),
    }));
  }, [selected, edges]);

  function updateSelected(
    update: (n: ZerodotFlowNode["data"]["graphNode"]) => ZerodotFlowNode["data"]["graphNode"],
  ) {
    const current = nodes.find((n) => n.id === openId);
    if (!current) return;
    const next = update(current.data.graphNode);
    setNodes((all) => all.map((n) => (n.id === openId ? { ...n, data: { graphNode: next } } : n)));
    // A switch can lose a case. Remove the edges that left from a port that is gone.
    const entry = catalogByType.get(next.type);
    const definition = registry.get(next.type) ?? entry;
    if (definition && entry) {
      const ports = new Set(outputPortsOf(definition, next.config));
      // A Merge node can lose an input. Its edges are removed too, so the graph has no edge into a
      // port that is gone. Raising the count again does not bring them back (undo does).
      const inPorts = new Set(inputPortsOf(definition, next.config));
      // A node with supply modes can stop giving the kind of the port it is connected to.
      const gives = supplyOutKind(entry, next.config, SUPPLY_OUT_PORT);
      const portKind = (e: Edge) => {
        const parent = nodes.find((n) => n.id === e.target);
        const parentEntry = parent && catalogByType.get(parent.data.graphNode.type);
        const name = (e.targetHandle ?? "").slice(SUPPLY_PORT_PREFIX.length);
        return parent && parentEntry
          ? supplyPortsOf(parentEntry, parent.data.graphNode.config).find((p) => p.name === name)
              ?.kind
          : undefined;
      };
      // A supply port that its showWhen hides now loses its nodes too.
      const supplyIn = new Set(
        supplyPortsOf(entry, next.config).map((p) => `${SUPPLY_PORT_PREFIX}${p.name}`),
      );
      const gone = (e: Edge) =>
        isSupplyFlowEdge(e)
          ? (e.source === next.id && entry.supplyModes !== undefined && portKind(e) !== gives) ||
            (e.target === next.id && !supplyIn.has(e.targetHandle ?? ""))
          : (e.source === next.id && !ports.has(e.sourceHandle ?? "out")) ||
            (e.target === next.id && !inPorts.has(e.targetHandle ?? "in"));
      const removed = edges.filter(gone).length;
      setEdges((all) => all.filter((e) => !gone(e)));
      if (removed > 0) {
        setMessage(m.editor_connections_removed({ count: removed }));
      }
    }
  }

  function onEvent(event: RunEvent) {
    switch (event.type) {
      case "run.started":
        setRunStatus("running");
        break;
      case "node.started":
        setStatuses((s) => ({ ...s, [event.nodeId]: "running" }));
        nodeStartTimes.current[event.nodeId] = Date.now();
        break;
      case "run.waiting":
        setRunStatus("waiting");
        break;
      case "node.waiting":
        setStatuses((s) => ({ ...s, [event.nodeId]: "waiting" }));
        break;
      case "node.succeeded": {
        setStatuses((s) => ({ ...s, [event.nodeId]: "succeeded" }));
        const startedAt = nodeStartTimes.current[event.nodeId];
        setIos((s) => ({
          ...s,
          [event.nodeId]: {
            ...s[event.nodeId],
            output: event.output,
            port: event.port,
            error: undefined,
            startedAt,
            executionTimeMs: startedAt ? Date.now() - startedAt : undefined,
          },
        }));
        delete nodeStartTimes.current[event.nodeId];
        break;
      }
      case "node.failed": {
        setStatuses((s) => ({ ...s, [event.nodeId]: "failed" }));
        const failStartedAt = nodeStartTimes.current[event.nodeId];
        setIos((s) => ({
          ...s,
          [event.nodeId]: {
            ...s[event.nodeId],
            error: event.error,
            startedAt: failStartedAt,
            executionTimeMs: failStartedAt ? Date.now() - failStartedAt : undefined,
          },
        }));
        delete nodeStartTimes.current[event.nodeId];
        break;
      }
      case "node.skipped":
        setStatuses((s) => ({ ...s, [event.nodeId]: "skipped" }));
        break;
      case "supply.used": {
        setStatuses((s) => ({ ...s, [event.nodeId]: event.status }));
        // The last call shows in the input and output panes of the supply node.
        const used = event.call;
        if (used) {
          setIos((s) => ({
            ...s,
            [event.nodeId]: {
              ...s[event.nodeId],
              input: used.input,
              output: used.output,
              port: used.method,
              error: used.error,
            },
          }));
        }
        break;
      }
      case "run.finished": {
        setRunStatus(event.status);
        if (event.status === "failed" && event.error) {
          const failedId = event.error.nodeId;
          const name = failedId
            ? nodesRef.current.find((n) => n.id === failedId)?.data.graphNode.name
            : undefined;
          toast.error(
            name
              ? m.editor_node_error({ name, message: event.error.message })
              : event.error.message,
          );
        }
        // A stopped run leaves nodes that did not end. They do not spin any more.
        if (event.status === "cancelled") {
          setStatuses((s) =>
            Object.fromEntries(
              Object.entries(s).map(([id, status]) => [
                id,
                status === "running" || status === "waiting" ? "idle" : status,
              ]),
            ),
          );
        }
        source.current?.close();
        source.current = null;
        setApiNote((note) => (note === "run" ? null : note));
        break;
      }
    }
  }

  /** Show a run live: open its stream and apply the node events to the canvas. */
  function watchRun(id: string) {
    const es = new EventSource(`/api/p/${projectSlug}/runs/${id}/events`);
    source.current = es;
    for (const type of EVENT_TYPES) {
      es.addEventListener(type, (message) => onEvent(JSON.parse((message as MessageEvent).data)));
    }
  }

  /**
   * A test run of this workflow that the API started. It shows as a full test run, with the
   * results of the last run removed. Nothing happens while this editor has a run of its own.
   */
  const watchExternalRunRef = useRef<(event: Extract<RunEvent, { type: "run.started" }>) => void>(
    () => {},
  );
  watchExternalRunRef.current = (event) => {
    if (event.workflowId !== workflow.id || event.mode !== "test") return;
    if (source.current || starting.current || ownRuns.current.has(event.runId)) return;
    setMessage(null);
    setStatuses({});
    setIos({});
    nodeStartTimes.current = {};
    setOpenId(null);
    setRunId(event.runId);
    setRunStatus("queued");
    setApiNote("run");
    markAgent("working");
    watchRun(event.runId);
  };

  function parseTriggerInput(): { ok: true; value: unknown } | { ok: false } {
    try {
      return { ok: true, value: JSON.parse(triggerInput) };
    } catch {
      setMessage(m.editor_trigger_input_invalid(), "error");
      return { ok: false };
    }
  }

  /** Remove the results of the last test run from the canvas and the side pane. */
  function clearResults() {
    source.current?.close();
    source.current = null;
    setApiNote((note) => (note === "run" ? null : note));
    setStatuses({});
    setIos({});
    nodeStartTimes.current = {};
    setRunId(null);
    setRunStatus(null);
    setMessage(null);
  }

  type Target = Parameters<typeof startTestRunFn>[0]["data"]["target"];

  /** One test run. `target` stops it early: run to a node, or run one node. */
  async function startRun(
    target?: Target,
    input?: unknown,
    keepOpen = false,
  ): Promise<string | undefined> {
    setMessage(null);
    const parsed = input === undefined ? parseTriggerInput() : { ok: true as const, value: input };
    if (!parsed.ok) return undefined;
    starting.current = true;
    try {
      source.current?.close();
      source.current = null;
      setApiNote((note) => (note === "run" ? null : note));
      // A step run keeps the results of the other nodes.
      if (target?.kind === "only") {
        setStatuses((s) => ({ ...s, [target.nodeId]: "running" }));
      } else {
        setStatuses({});
        setIos({});
        nodeStartTimes.current = {};
        if (!keepOpen) setOpenId(null);
      }
      const result = await startTestRunFn({
        data: { projectSlug, workflowId: workflow.id, graph, input: parsed.value, target },
      });
      ownRuns.current.add(result.runId);
      setRunId(result.runId);
      setRunStatus("queued");
      watchRun(result.runId);
      return result.runId;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : m.editor_run_start_failed());
      return undefined;
    } finally {
      starting.current = false;
    }
  }

  /** The Execute workflow button. A Webhook or an app trigger waits for an event. */
  function testRun() {
    const listenable = nodes.find(
      (n) => isWebhookType(n.data.graphNode.type) || hasServiceTest(n.data.graphNode.type),
    );
    if (listenable) return void listenForTestEvent(listenable.id, true);
    return startRun();
  }

  const runActive = runStatus === "queued" || runStatus === "running" || runStatus === "waiting";

  /** The Stop button. The run.finished event updates the canvas. */
  async function stopRun() {
    if (!runId) return;
    try {
      const { status } = await cancelTestRunFn({ data: { projectSlug, runId } });
      setRunStatus(status);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : m.editor_run_stop_failed(), "error");
    }
  }

  /** Last known output of each node. Pinned data fills in for a node that has not run. */
  function knownOutputs() {
    const known: Record<string, { port: string; data: unknown }> = {};
    for (const node of nodes) {
      const io = ios[node.id];
      const pinned = node.data.graphNode.pinned;
      if (io?.output !== undefined) known[node.id] = { port: io.port ?? "out", data: io.output };
      else if (pinned) known[node.id] = pinned;
    }
    return known;
  }

  function executeStep(node: ZerodotFlowNode | null = selected) {
    if (!node) return;
    // A Webhook or an app trigger has no input to run on. It waits for an event at its test URL.
    const type = node.data.graphNode.type;
    if (isWebhookType(type) || hasServiceTest(type)) {
      if (listeningId !== node.id) void listenForTestEvent(node.id);
      return;
    }
    const input = inputFor(node);
    if (input === undefined) {
      // The nodes before this one have no data yet. Run them first, when the run can get here.
      if (runStartsBefore(node.id)) {
        return startRun({ kind: "to", nodeId: node.id }, undefined, true);
      }
      setMessage(m.editor_no_input());
      return;
    }
    return startRun({ kind: "only", nodeId: node.id, input, outputs: knownOutputs() });
  }

  /** True when a test run starts at a trigger that leads to the node and needs no event. */
  function runStartsBefore(nodeId: string) {
    // The engine starts a test run at the first trigger node.
    const trigger = nodes.find((n) => isTriggerType(n.data.graphNode.type));
    if (!trigger) return false;
    const type = trigger.data.graphNode.type;
    if (!trigger.data.graphNode.pinned && (isWebhookType(type) || hasServiceTest(type))) {
      return false;
    }
    const seen = new Set<string>();
    const queue = [nodeId];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (id === trigger.id) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const e of edges) if (e.target === id && !isSupplyFlowEdge(e)) queue.push(e.source);
    }
    return false;
  }

  // A webhook trigger gets its test URL when its dialog opens. It does not need a publish.
  const selectedId = selected?.id;
  const selectedType = selected?.data.graphNode.type;
  const selectedConfig = selected?.data.graphNode.config;
  const selectedPath = typeof selectedConfig?.path === "string" ? selectedConfig.path : undefined;
  const loadTestUrl = useCallback(
    (nodeId: string, path: string | undefined) => {
      testWebhookUrlFn({ data: { projectSlug, workflowId: workflow.id, nodeId, path } })
        .then(({ url }) => setTestUrls((urls) => ({ ...urls, [nodeId]: url })))
        .catch(() => undefined);
    },
    [projectSlug, workflow.id],
  );
  useEffect(() => {
    if (!selectedId || !selectedType) return;
    if (!isWebhookType(selectedType) && !hasServiceTest(selectedType)) return;
    loadTestUrl(selectedId, selectedPath);
  }, [selectedId, selectedType, selectedPath, loadTestUrl]);

  /** `whole`: the event starts the whole workflow, not only the trigger node. */
  async function listenForTestEvent(nodeId: string | undefined = selected?.id, whole = false) {
    const target = nodesRef.current.find((n) => n.id === nodeId)?.data.graphNode;
    const config = target?.config;
    const nodeType = target?.type;
    if (!nodeId || !config || listenPending.current) return;
    setMessage(null);
    listenPending.current = true;
    try {
      // One listen at a time. The server keeps the old one open until it times out.
      if (listeningId && listeningId !== nodeId) await stopListening();
      await listenForTestEventFn({
        data: {
          projectSlug,
          workflowId: workflow.id,
          nodeId,
          path: typeof config.path === "string" ? config.path : undefined,
          service: serviceOf(nodeId),
          method:
            typeof config.httpMethod === "string"
              ? config.httpMethod
              : nodeType === "trigger.webhook" || serviceOf(nodeId)
                ? "POST"
                : "GET",
          // This node answers by itself, so the test route answers at once.
          mode:
            nodeType === "trigger.webhook" && typeof config.responseMode === "string"
              ? config.responseMode
              : "immediate",
        },
      });
      listenWholeRef.current = whole;
      setListeningId(nodeId);
      loadTestUrl(nodeId, typeof config.path === "string" ? config.path : undefined);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : m.editor_listen_failed(), "error");
    } finally {
      listenPending.current = false;
    }
  }

  /** True while a listen request is open. A second click does not send a second one. */
  const listenPending = useRef(false);
  const listenWholeRef = useRef(false);
  const gotTestEventRef = useRef<(nodeId: string, event: unknown) => void | Promise<void>>(
    () => {},
  );
  gotTestEventRef.current = async (nodeId, event) => {
    setTriggerInput(JSON.stringify(event, null, 2));
    const mode = nodesRef.current.find((n) => n.id === nodeId)?.data.graphNode.config.responseMode;
    if (mode !== "lastNode" && mode !== "respondNode" && !listenWholeRef.current) {
      void startRun({ kind: "only", nodeId, input: event, outputs: knownOutputs() });
      return;
    }
    // The caller waits for an answer. Run the whole workflow, and tell the test URL which run answers.
    const started = await startRun(undefined, event);
    if (!started) return;
    await linkTestRunFn({
      data: { projectSlug, workflowId: workflow.id, nodeId, path: pathOf(nodeId), runId: started },
    }).catch(() => undefined);
  };

  /** An app trigger needs its credential and config, to move its webhook at the service to the test URL. */
  function serviceOf(nodeId: string) {
    const node = nodesRef.current.find((n) => n.id === nodeId)?.data.graphNode;
    if (!node || !hasServiceTest(node.type)) return undefined;
    return { type: node.type, credentialId: node.credentialId ?? null, config: node.config };
  }

  /** The path of a Webhook node. It is part of the test URL. */
  function pathOf(nodeId: string): string | undefined {
    const path = nodesRef.current.find((n) => n.id === nodeId)?.data.graphNode.config.path;
    return typeof path === "string" ? path : undefined;
  }

  async function stopListening() {
    const nodeId = listeningId;
    setListeningId(null);
    if (!nodeId) return;
    await stopListeningFn({
      data: {
        projectSlug,
        workflowId: workflow.id,
        nodeId,
        path: pathOf(nodeId),
        service: serviceOf(nodeId),
      },
    }).catch(() => undefined);
  }

  // Ask the server once a second. The test URL stores the first request that it gets.
  const stopListeningRef = useRef(stopListening);
  stopListeningRef.current = stopListening;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the tick must not restart on each render
  useEffect(() => {
    if (!listeningId) return;
    const deadline = Date.now() + 120_000;
    const timer = setInterval(async () => {
      if (Date.now() > deadline) {
        void stopListeningRef.current();
        return;
      }
      try {
        const { event } = await takeTestEventFn({
          data: {
            projectSlug,
            workflowId: workflow.id,
            nodeId: listeningId,
            path: pathOf(listeningId),
            service: serviceOf(listeningId),
          },
        });
        if (event === null) return;
        setListeningId(null);
        // The timer started in an old render. This ref holds the newest graph and results.
        gotTestEventRef.current(listeningId, event);
      } catch {
        // The next tick tries again.
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [listeningId, projectSlug, workflow.id]);

  /** A version was copied into the draft on the server. Show it on the canvas. */
  function showRestored(draftGraph: Json, version: number) {
    const next = parseGraph(draftGraph);
    const flow = toFlow(next);
    lastSaved.current = JSON.stringify(next);
    setNodes(flow.nodes);
    setEdges(flow.edges);
    setOpenId(null);
    setSaveState("saved");
    setMessage(m.editor_draft_restored({ version }));
  }

  /** Saves the canvas now when autosave has not run yet, so an export matches the canvas. */
  async function saveNow() {
    await afterSaves(async () => {
      if (json === lastSaved.current) return;
      if (graph.nodes.some((n) => !catalogByType.has(n.type))) return;
      await saveDraftFn({
        data: { projectSlug, workflowId: workflow.id, graph, base: lastSaved.current },
      });
      lastSaved.current = json;
      setSaveState("saved");
    });
  }

  /** Download the saved draft. Autosave runs first, so the file matches the canvas. */
  async function exportFile() {
    setMessage(null);
    try {
      await saveNow();
      const file = await exportWorkflowFn({ data: { projectSlug, workflowId: workflow.id } });
      const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${workflow.name.replace(/[^\w-]+/g, "-")}.zerodot.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : m.editor_export_failed(), "error");
    }
  }

  async function publish() {
    setMessage(null);
    try {
      const result = await afterSaves(async () => {
        const published = await publishFn({
          data: { projectSlug, workflowId: workflow.id, graph, base: lastSaved.current },
        });
        lastSaved.current = json;
        return published;
      });
      setPublishedJson(lastSaved.current);
      setSaveState("saved");
      setMessage(m.editor_published_version({ version: result.version }), "success");
      await router.invalidate();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : m.editor_publish_failed(), "error");
    }
  }

  async function toggleActive(next: boolean) {
    if (next && !hasTrigger) {
      toast.warning(m.editor_need_trigger());
      return;
    }
    if (next && !workflow.published) {
      toast.warning(m.editor_need_publish());
      return;
    }
    try {
      await setActiveFn({ data: { projectSlug, workflowId: workflow.id, active: next } });
      setActive(next);
      setMessage(null);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : m.workflows_change_state_failed(),
        "error",
      );
    }
  }

  /** The input of a node is the output of its parent. A trigger gets the test input. */
  function inputFor(node: ZerodotFlowNode): unknown {
    const incoming = edges.filter((e) => e.target === node.id && !isSupplyFlowEdge(e));
    if (incoming.length === 0) return parsedTriggerInput;
    // A join node (Merge) gets the data of each input port, like the engine gives it.
    const joinDefinition = registry.get(node.data.graphNode.type);
    if (joinDefinition?.join) {
      const byPort: Record<string, unknown> = {};
      for (const edge of incoming) {
        const port = edge.targetHandle ?? "in";
        const parent = nodes.find((n) => n.id === edge.source);
        const data = ios[edge.source]?.output ?? parent?.data.graphNode.pinned?.data;
        if (data !== undefined && byPort[port] === undefined) byPort[port] = data;
      }
      return Object.keys(byPort).length > 0 ? byPort : undefined;
    }
    // A node can have more than one parent. Use the first parent that has data.
    for (const edge of incoming) {
      const parent = nodes.find((n) => n.id === edge.source);
      const data = ios[edge.source]?.output ?? parent?.data.graphNode.pinned?.data;
      if (data !== undefined) return data;
    }
    return undefined;
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: catalogTick means the catalog changed
  const addGroups = useMemo(() => {
    const query = addQuery.trim().toLowerCase();
    const visible = catalog.filter((entry) => {
      if (addSupply) {
        return (
          entry.supplies === addSupply.port.kind ||
          supplyModeConfig(entry, addSupply.port.kind) !== undefined ||
          (addSupply.port.kind === TOOL_KIND && entry.usableAsTool)
        );
      }
      if (addConsumer) return entry.supplyPorts?.some((p) => p.kind === addConsumer.kind) === true;
      // A node before an input needs an output to connect.
      if (addBefore && entry.ports.out.length === 0) return false;
      // A supply node takes no data. It is added from the supply port of its parent only.
      if (entry.supplies !== undefined) return false;
      return !((insertEdgeId || addFrom) && isTriggerType(entry.type));
    });
    if (addApp) {
      const groups = new Map<string, AddRow[]>();
      for (const entry of visible) {
        if (appOf(entry) !== addApp) continue;
        const labelMatch = !query || nodeText(entry).includes(query);
        const group = entry.category === "trigger" ? "triggers" : "actions";
        // A node with actions gives one row for each action.
        const rows: AddRow[] = entry.actions?.length
          ? entry.actions
              .filter((action) => labelMatch || action.label.toLowerCase().includes(query))
              .map((action, index) => ({
                kind: "node",
                key: `${entry.type}#${index}`,
                entry,
                action,
              }))
          : labelMatch
            ? [{ kind: "node", key: entry.type, entry }]
            : [];
        groups.set(group, [...(groups.get(group) ?? []), ...rows]);
      }
      return [...groups];
    }
    const matched = visible.filter((entry) => {
      return !query || searchText({ ...entry, app: appOf(entry) }).includes(query);
    });
    const apps = new Map<string, CatalogEntry[]>();
    for (const entry of matched) {
      const app = appOf(entry);
      if (app) apps.set(app, [...(apps.get(app) ?? []), entry]);
    }
    const groups = new Map<string, AddRow[]>();
    // On a tool port, the nodes that run as tools sit in their own group.
    const groupOf = (entry: CatalogEntry) => {
      if (!addSupply) return entry.category;
      if (
        entry.supplies !== undefined ||
        supplyModeConfig(entry, addSupply.port.kind) !== undefined ||
        RECOMMENDED_TOOLS.has(entry.type)
      ) {
        return m.editor_group_recommended();
      }
      return m.editor_group_action_in_app();
    };
    const add = (category: string, row: AddRow) =>
      groups.set(category, [...(groups.get(category) ?? []), row]);
    const placed = new Set<string>();
    for (const entry of matched) {
      const app = appOf(entry);
      const members = app ? (apps.get(app) ?? []) : [];
      // A node with actions gets its own app row, so the user sees its operations.
      if (!app || (members.length < 2 && !entry.actions?.length)) {
        add(groupOf(entry), { kind: "node", key: entry.type, entry });
      } else if (!placed.has(app)) {
        placed.add(app);
        // The app sits with its actions. An app with triggers only sits with the triggers.
        const first = members.find((m) => m.category !== "trigger") ?? members[0] ?? entry;
        add(groupOf(first), {
          kind: "app",
          key: `app:${app}`,
          app,
          entries: members,
        });
      }
    }
    // The recommended group comes first.
    return [...groups].sort(
      ([a], [b]) => Number(b === "Recommended") - Number(a === "Recommended"),
    );
  }, [addQuery, addApp, insertEdgeId, addFrom, addSupply, addBefore, addConsumer, catalogTick]);

  async function commitRename() {
    const next = renaming?.trim();
    setRenaming(null);
    if (!next || next === name) return;
    try {
      const saved = await renameWorkflowFn({
        data: { projectSlug, workflowId: workflow.id, name: next },
      });
      setName(saved.name);
    } catch {
      setMessage(m.editor_rename_failed(), "error");
    }
  }

  const [addActive, setAddActive] = useState(0);
  /** Categories the person opened or closed. Null: every category is open. */
  const [openCategories, setOpenCategories] = useState<string[] | null>(null);
  // A search opens every category that has a match.
  const isCategoryOpen = useCallback(
    (category: string) =>
      addQuery.trim() !== "" || openCategories === null || openCategories.includes(category),
    [addQuery, openCategories],
  );
  function toggleCategory(category: string) {
    const current = openCategories ?? addGroups.map(([name]) => name);
    setOpenCategories(
      current.includes(category) ? current.filter((c) => c !== category) : [...current, category],
    );
    setAddActive(0);
  }
  const addFlat = useMemo(
    () =>
      addGroups.flatMap(([category, rows]) =>
        addQuery.trim() !== "" || openCategories === null || openCategories.includes(category)
          ? rows
          : [],
      ),
    [addGroups, openCategories, addQuery],
  );
  const activeRow = addFlat[Math.min(addActive, addFlat.length - 1)];
  const activeKey = activeRow?.key;

  const addAppEntry = addApp ? catalog.find((entry) => appOf(entry) === addApp) : undefined;

  function openApp(app: string | null) {
    setAddApp(app);
    setAddQuery("");
    setAddActive(0);
  }

  function pickRow(row: AddRow) {
    if (row.kind === "app") openApp(row.app);
    else pickNode(row.entry.type, row.action?.config);
  }

  function pickNode(type: string, config?: Record<string, unknown>) {
    if (addSupply) addSupplyNode(type, addSupply, config);
    else if (addConsumer) addConsumerNode(type, addConsumer, config);
    else if (addBefore) addBeforeNode(type, addBefore, config);
    else if (insertEdgeId) insertNode(type, insertEdgeId, config);
    else addNode(type, addFrom ?? undefined, config);
    setAddOpen(false);
    setAddQuery("");
    setAddApp(null);
    setInsertEdgeId(null);
    setAddFrom(null);
    setAddSupply(null);
    setAddBefore(null);
    setAddConsumer(null);
    setAddAt(null);
  }

  useEffect(() => {
    if (!addOpen || !activeKey) return;
    document.getElementById(`add-node-${activeKey}`)?.scrollIntoView({ block: "nearest" });
  }, [addOpen, activeKey]);

  // Each node and edge reads only its own value from these stores.
  const [statusStore] = useState(() => createKeyedStore<NodeRunStatus>());
  const [edgeCountStore] = useState(() => createKeyedStore<number>());
  useLayoutEffect(() => {
    statusStore.set(statuses);
  }, [statusStore, statuses]);
  useLayoutEffect(() => {
    edgeCountStore.set(edgeCounts);
  }, [edgeCountStore, edgeCounts]);
  // The step function closes over the nodes. A ref keeps the actions value stable.
  const executeStepRef = useRef(executeStep);
  executeStepRef.current = executeStep;
  const editorActions = useMemo(
    () => ({
      addAfter: (nodeId: string, port: string) => {
        setAddFrom({ nodeId, port });
        setAddOpen(true);
      },
      addSupply: (nodeId: string, port: SupplyPort) => {
        setAddSupply({ nodeId, port });
        setAddOpen(true);
      },
      executeNode: (nodeId: string) =>
        void executeStepRef.current(nodesRef.current.find((n) => n.id === nodeId) ?? null),
      openNode: setOpenId,
      insertOnEdge: (edgeId: string) => {
        setInsertEdgeId(edgeId);
        setAddOpen(true);
      },
    }),
    [],
  );
  const onNodeDoubleClick = useCallback(
    (_: unknown, node: { id: string }) => setOpenId(node.id),
    [],
  );
  const onFlowInit = useCallback((instance: ReactFlowInstance<ZerodotFlowNode, Edge>) => {
    flowRef.current = instance;
  }, []);

  const parsedTriggerInput = useMemo((): unknown => {
    try {
      return JSON.parse(triggerInput);
    } catch {
      return undefined;
    }
  }, [triggerInput]);
  // The context values below keep their identity while their content is the same.
  const nodeNames = useShallowStable(
    useMemo(() => nodes.map((n) => n.data.graphNode.name), [nodes]),
  );
  const nodeOutputs = useShallowStable(
    useMemo(() => {
      const known: Record<string, unknown> = {};
      for (const n of nodes) {
        const data = ios[n.id]?.output ?? n.data.graphNode.pinned?.data;
        if (data !== undefined) known[n.data.graphNode.name] = data;
      }
      return known;
    }, [nodes, ios]),
  );
  const resumeNames = useShallowStable(
    useMemo(
      () =>
        nodes
          .filter((n) =>
            registry.get(n.data.graphNode.type)?.waitsForCallback?.(n.data.graphNode.config),
          )
          .map((n) => n.data.graphNode.name),
      [nodes],
    ),
  );
  // A hint is a new object each time. Compare each one by its fields.
  const credentialHintsRaw = useMemo(
    () => credentials.map((c) => ({ name: c.name, type: c.type, fields: c.fields ?? [] })),
    [credentials],
  );
  const credentialHints = useShallowStable(credentialHintsRaw);
  const inputData = useShallowStable(selected ? inputFor(selected) : undefined);
  const selectedIo = useShallowStable(
    selected ? { ...ios[selected.id], input: inputData } : undefined,
  );
  const onCredentialCreated = useStableCallback((created: SavedCredential) =>
    setCredentials((all) => [...all.filter((c) => c.id !== created.id), created]),
  );
  const onListen = useStableCallback(() => listenForTestEvent());
  const onStopListen = useStableCallback(() => stopListening());
  const onCloseDialog = useStableCallback(() => setOpenId(null));
  const onChangeSelected = useStableCallback(updateSelected);
  const onExecuteStep = useStableCallback(() => void executeStep());
  const onRunToHere = useStableCallback(
    () => void (selected && startRun({ kind: "to", nodeId: selected.id })),
  );
  const webhookUrl = workflow.triggers.find((t) => t.nodeId === selected?.id && t.url)?.url ?? null;

  // Handlers with a fixed identity, so the memoized parts below do not render again for a new closure.
  const stableToggleActive = useStableCallback(toggleActive);
  const stableShowRestored = useStableCallback(showRestored);
  const stableSaveNow = useStableCallback(saveNow);
  const stableSaveSettings = useStableCallback(saveSettings);
  const stablePublish = useStableCallback(publish);
  const stableExportFile = useStableCallback(exportFile);
  const stableCommitRename = useStableCallback(commitRename);
  const stableTestRun = useStableCallback(testRun);
  const stableStopListening = useStableCallback(stopListening);
  const stableStopRun = useStableCallback(stopRun);
  const stableClearResults = useStableCallback(clearResults);
  const stableToggleCategory = useStableCallback(toggleCategory);
  const stableOpenApp = useStableCallback(openApp);
  const stablePickRow = useStableCallback(pickRow);
  const hasResults = Object.keys(ios).length > 0;

  // The top bar. It does not render again when a node moves or gets selected.
  const toolbar = useMemo(
    () => (
      <div className="flex items-center gap-1.5 border-b px-4 py-2 max-md:px-2">
        <Tooltip label={m.nav_about()} side="bottom">
          <button
            type="button"
            onClick={openAbout}
            className={cn(
              "flex cursor-pointer items-center rounded-md px-1.5 py-0.5 transition-colors duration-150 ease-out hover:bg-muted",
              !sidebarHidden && "md:hidden",
            )}
          >
            <LogoMark className="text-base md:hidden" />
            <Logo className="text-base max-md:hidden" />
          </button>
        </Tooltip>
        <span
          aria-hidden="true"
          className={cn("mx-0.5 h-4 w-px bg-border", !sidebarHidden && "md:hidden")}
        />
        <Link
          to="/p/$projectSlug/workflows"
          params={{ projectSlug }}
          search={{ all: true }}
          className="rounded-md px-1.5 py-0.5 text-muted-foreground transition-colors duration-150 ease-out hover:text-foreground max-md:hidden"
        >
          {m.workflows_title()}
        </Link>
        <HugeiconsIcon
          icon={ArrowRight01Icon}
          aria-hidden="true"
          className="size-3.5 text-muted-foreground/60 max-md:hidden"
        />
        {renaming === null ? (
          <button
            type="button"
            aria-label={m.editor_rename_label()}
            title={m.editor_rename()}
            onClick={() => setRenaming(name)}
            className="min-w-0 max-w-64 cursor-text truncate rounded-md px-1.5 py-0.5 font-semibold transition-colors duration-150 ease-out hover:bg-muted"
          >
            {name}
          </button>
        ) : (
          <input
            // biome-ignore lint/a11y/noAutofocus: the person just chose to edit the name
            autoFocus
            aria-label={m.editor_name_label()}
            value={renaming}
            maxLength={120}
            onChange={(event) => setRenaming(event.target.value)}
            onFocus={(event) => event.target.select()}
            onBlur={stableCommitRename}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") setRenaming(null);
            }}
            className="rounded-md border bg-background px-1.5 py-0.5 font-semibold outline-none"
          />
        )}
        <span
          aria-live="polite"
          className={`ml-1.5 flex items-center gap-1.5 ${saveState === "error" ? "text-destructive" : "text-muted-foreground"}`}
        >
          <span
            aria-hidden="true"
            className={`size-1.5 rounded-full transition-colors duration-150 ${
              saveState === "saving"
                ? "animate-pulse bg-muted-foreground motion-reduce:animate-none"
                : saveState === "error"
                  ? "bg-destructive"
                  : "bg-muted-foreground/40"
            }`}
          />
          {/* On a phone only the dot shows the save state. */}
          <span className="max-md:sr-only">
            {saveState === "saving"
              ? m.editor_saving()
              : saveState === "error"
                ? m.editor_not_saved()
                : m.editor_saved()}
          </span>
        </span>
        {/* The AI indicator. It stays in the DOM, so it can fade out, and it keeps
            the last text while it goes. A new text comes in with a short blur. */}
        <span
          aria-live="polite"
          className={cn(
            "ml-3 flex items-center gap-1.5 font-medium transition-[opacity,filter,translate] ease-[cubic-bezier(0.23,1,0.32,1)]",
            agentLabel
              ? "opacity-100 blur-none duration-300"
              : "pointer-events-none -translate-x-1 opacity-0 blur-[2px] duration-200",
          )}
        >
          <HugeiconsIcon
            icon={MagicWand01Icon}
            aria-hidden="true"
            className={cn("size-3.5 shrink-0 text-primary", agent !== "waiting" && "ai-sparkle")}
          />
          <span
            key={shownLabel}
            className={cn(
              "ai-enter max-md:sr-only",
              agent === "waiting" ? "text-primary" : "ai-shimmer",
            )}
          >
            {shownLabel}
          </span>
        </span>
        <div className="ml-auto flex items-center gap-2">
          {moveOpen && (
            <MoveDialog
              projectSlug={projectSlug}
              targets={moveTargets}
              workflows={[{ id: workflow.id, name: workflow.name }]}
              onClose={() => setMoveOpen(false)}
              onMoved={() =>
                router.navigate({
                  to: "/p/$projectSlug/workflows",
                  params: { projectSlug },
                  search: { all: true },
                })
              }
            />
          )}
          {copyOpen && (
            <CopyDialog
              projectSlug={projectSlug}
              targets={moveTargets}
              workflows={[{ id: workflow.id, name: workflow.name }]}
              onClose={() => setCopyOpen(false)}
              onCopied={() =>
                router.navigate({
                  to: "/p/$projectSlug/workflows",
                  params: { projectSlug },
                  search: { all: true },
                })
              }
            />
          )}
          {shareOpen && (
            <ShareDialog
              projectSlug={projectSlug}
              workflowId={workflow.id}
              workflowName={workflow.name}
              beforeShare={stableSaveNow}
              onClose={() => setShareOpen(false)}
            />
          )}
          <RunsSheet
            open={runsOpen}
            onOpenChange={setRunsOpen}
            container={canvasEl}
            projectSlug={projectSlug}
            workflowId={workflow.id}
          />
          <VersionHistory
            open={historyOpen}
            onOpenChange={setHistoryOpen}
            container={canvasEl}
            projectSlug={projectSlug}
            workflowId={workflow.id}
            onRestored={stableShowRestored}
          />
          <Sheet open={settingsOpen} onOpenChange={setSettingsOpen} modal={false}>
            <SheetContent container={canvasEl}>
              <SheetHeader>
                <SheetTitle>{m.editor_settings()}</SheetTitle>
              </SheetHeader>
              <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4">
                <section className="flex flex-col gap-4">
                  <h3 className="font-medium text-muted-foreground">
                    {m.editor_settings_general()}
                  </h3>
                  <Field>
                    <FieldLabel htmlFor="workflow-description">{m.common_description()}</FieldLabel>
                    <Textarea
                      id="workflow-description"
                      rows={2}
                      maxLength={500}
                      value={description}
                      onChange={(event) => setDescription(event.target.value)}
                      onBlur={() => {
                        const next = description.trim();
                        if (next === saved.current.description) return;
                        saved.current.description = next;
                        void stableSaveSettings({ description: next || null }, () => undefined);
                      }}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="workflow-tags">{m.editor_tags()}</FieldLabel>
                    <Input
                      id="workflow-tags"
                      placeholder={m.editor_tags_placeholder()}
                      value={tags}
                      onChange={(event) => setTags(event.target.value)}
                      onBlur={() => {
                        const next = [
                          ...new Set(
                            tags
                              .split(",")
                              .map((tag) => tag.trim())
                              .filter(Boolean),
                          ),
                        ].slice(0, 10);
                        setTags(next.join(", "));
                        if (next.join(",") === saved.current.tags.join(",")) return;
                        const previous = saved.current.tags;
                        saved.current.tags = next;
                        void stableSaveSettings({ tags: next }, () => {
                          saved.current.tags = previous;
                          setTags(previous.join(", "));
                        });
                      }}
                    />
                    <FieldDescription>{m.editor_tags_help()}</FieldDescription>
                  </Field>
                </section>
                <section className="flex flex-col gap-4">
                  <h3 className="font-medium text-muted-foreground">
                    {m.editor_settings_execution()}
                  </h3>
                  <Field>
                    <FieldLabel htmlFor="workflow-timezone">
                      {m.settings_timezone_label()}
                    </FieldLabel>
                    <TimezoneSelect
                      id="workflow-timezone"
                      className="w-full"
                      value={timezone}
                      inheritLabel={m.editor_project_timezone({
                        zone: workflow.projectTimezone || "UTC",
                      })}
                      onChange={async (next) => {
                        const previous = timezone;
                        setTimezone(next);
                        try {
                          await setWorkflowTimezoneFn({
                            data: {
                              projectSlug,
                              workflowId: workflow.id,
                              timezone: next || null,
                            },
                          });
                        } catch {
                          setTimezone(previous);
                          setMessage(m.editor_save_timezone_failed(), "error");
                        }
                      }}
                    />
                    <FieldDescription>
                      Schedule nodes use it when they set no time zone of their own.
                    </FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="workflow-timeout">{m.editor_timeout()}</FieldLabel>
                    <Input
                      id="workflow-timeout"
                      type="number"
                      min={1}
                      max={86400}
                      placeholder={m.editor_timeout_default()}
                      value={timeout}
                      onChange={(event) => setTimeoutSeconds(event.target.value)}
                      onBlur={() => {
                        const parsed = Number.parseInt(timeout, 10);
                        const next =
                          Number.isFinite(parsed) && parsed >= 1 ? Math.min(parsed, 86_400) : null;
                        setTimeoutSeconds(next?.toString() ?? "");
                        if (next === saved.current.timeoutSeconds) return;
                        const previous = saved.current.timeoutSeconds;
                        saved.current.timeoutSeconds = next;
                        void stableSaveSettings({ timeoutSeconds: next }, () => {
                          saved.current.timeoutSeconds = previous;
                          setTimeoutSeconds(previous?.toString() ?? "");
                        });
                      }}
                    />
                    <FieldDescription>{m.editor_timeout_help()}</FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="workflow-error-workflow">
                      {m.editor_error_workflow()}
                    </FieldLabel>
                    <Combobox
                      id="workflow-error-workflow"
                      className="w-full"
                      items={[
                        { value: NO_ERROR_WORKFLOW, label: m.editor_none() },
                        ...otherWorkflows.map((w) => ({ value: w.id, label: w.name })),
                      ]}
                      value={errorWorkflowId || NO_ERROR_WORKFLOW}
                      placeholder={m.editor_search_workflows()}
                      onValueChange={(next) => {
                        const value = next === NO_ERROR_WORKFLOW ? "" : next;
                        const previous = errorWorkflowId;
                        setErrorWorkflowId(value);
                        void stableSaveSettings({ errorWorkflowId: value || null }, () =>
                          setErrorWorkflowId(previous),
                        );
                      }}
                    />
                    <FieldDescription>{m.editor_error_workflow_help()}</FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="workflow-auto-retry">{m.editor_auto_retries()}</FieldLabel>
                    <Input
                      id="workflow-auto-retry"
                      type="number"
                      min={0}
                      max={10}
                      value={autoRetryMax}
                      onChange={(event) => setAutoRetryMax(event.target.value)}
                      onBlur={() => {
                        const parsed = Number.parseInt(autoRetryMax, 10);
                        const next = Number.isFinite(parsed)
                          ? Math.min(Math.max(parsed, 0), 10)
                          : 0;
                        setAutoRetryMax(next.toString());
                        if (next === saved.current.autoRetryMax) return;
                        const previous = saved.current.autoRetryMax;
                        saved.current.autoRetryMax = next;
                        void stableSaveSettings({ autoRetryMax: next }, () => {
                          saved.current.autoRetryMax = previous;
                          setAutoRetryMax(previous.toString());
                        });
                      }}
                    />
                    <FieldDescription>{m.editor_auto_retries_help()}</FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="workflow-auto-retry-wait">
                      {m.editor_retry_wait()}
                    </FieldLabel>
                    <Input
                      id="workflow-auto-retry-wait"
                      type="number"
                      min={0}
                      max={3600}
                      value={autoRetryWait}
                      onChange={(event) => setAutoRetryWait(event.target.value)}
                      onBlur={() => {
                        const parsed = Number.parseFloat(autoRetryWait);
                        const seconds = Number.isFinite(parsed)
                          ? Math.min(Math.max(parsed, 0), 3600)
                          : 0;
                        const next = Math.round(seconds * 1000);
                        setAutoRetryWait((next / 1000).toString());
                        if (next === saved.current.autoRetryBackoffMs) return;
                        const previous = saved.current.autoRetryBackoffMs;
                        saved.current.autoRetryBackoffMs = next;
                        void stableSaveSettings({ autoRetryBackoffMs: next }, () => {
                          saved.current.autoRetryBackoffMs = previous;
                          setAutoRetryWait((previous / 1000).toString());
                        });
                      }}
                    />
                  </Field>
                </section>
                <section className="flex flex-col gap-4">
                  <h3 className="font-medium text-muted-foreground">
                    {m.editor_settings_run_data()}
                  </h3>
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="workflow-save-success">{m.editor_save_success_data()}</label>
                    <Switch
                      id="workflow-save-success"
                      checked={saveSuccessData}
                      onCheckedChange={(next) => {
                        setSaveSuccessData(next);
                        void stableSaveSettings({ saveSuccessData: next }, () =>
                          setSaveSuccessData(!next),
                        );
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="workflow-save-failure">{m.editor_save_failure_data()}</label>
                    <Switch
                      id="workflow-save-failure"
                      checked={saveFailureData}
                      onCheckedChange={(next) => {
                        setSaveFailureData(next);
                        void stableSaveSettings({ saveFailureData: next }, () =>
                          setSaveFailureData(!next),
                        );
                      }}
                    />
                  </div>
                  <p className="text-pretty text-muted-foreground">{m.editor_run_data_help()}</p>
                </section>
              </div>
            </SheetContent>
          </Sheet>
          {/* Publish and the workflow menu are one split button. */}
          <div className="flex">
            <Button
              className="rounded-r-none"
              onClick={stablePublish}
              disabled={!hasChanges}
              title={hasChanges ? m.editor_publish_hint() : m.editor_publish_none()}
            >
              <HugeiconsIcon icon={Rocket01Icon} />
              {m.editor_publish()}
            </Button>
            <DropdownMenu>
              <Tooltip label={m.editor_more()} side="bottom">
                <DropdownMenuTrigger
                  render={
                    <Button
                      size="icon"
                      variant={hasChanges ? "default" : "secondary"}
                      className={cn(
                        "rounded-l-none border-l",
                        hasChanges ? "border-primary-foreground/20" : "border-border",
                      )}
                    />
                  }
                  aria-label={m.editor_more()}
                >
                  <HugeiconsIcon icon={ArrowDown01Icon} />
                </DropdownMenuTrigger>
              </Tooltip>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onClick={() => {
                    setSettingsOpen(false);
                    setHistoryOpen(false);
                    setRunsOpen(true);
                  }}
                >
                  <HugeiconsIcon icon={CheckListIcon} />
                  {m.editor_runs()}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => {
                    setSettingsOpen(false);
                    setRunsOpen(false);
                    setHistoryOpen(true);
                  }}
                >
                  <HugeiconsIcon icon={Clock01Icon} />
                  {m.editor_version_history()}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => {
                    setHistoryOpen(false);
                    setRunsOpen(false);
                    setSettingsOpen(true);
                  }}
                >
                  <HugeiconsIcon icon={Settings02Icon} />
                  {m.editor_settings()}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={stableExportFile}>
                  <HugeiconsIcon icon={Download01Icon} />
                  {m.editor_export_file()}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setShareOpen(true)}>
                  <HugeiconsIcon icon={Share08Icon} />
                  {m.editor_share()}
                </DropdownMenuItem>
                {moveTargets.length > 0 && (
                  <DropdownMenuItem
                    onClick={() => {
                      // Save first: the draft must not stay behind in this project.
                      void stableSaveNow().then(() => setMoveOpen(true));
                    }}
                  >
                    <HugeiconsIcon icon={FolderTransferIcon} />
                    Move to project
                  </DropdownMenuItem>
                )}
                {moveTargets.length > 0 && (
                  <DropdownMenuItem
                    onClick={() => {
                      void stableSaveNow().then(() => setCopyOpen(true));
                    }}
                  >
                    <HugeiconsIcon icon={Copy01Icon} />
                    Copy to project
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <div className="ml-1 flex items-center gap-2">
            <Switch id="workflow-active" checked={active} onCheckedChange={stableToggleActive} />
            <label htmlFor="workflow-active">{m.editor_active()}</label>
          </div>
        </div>
      </div>
    ),
    [
      saveState,
      stableToggleActive,
      workflow.id,
      timezone,
      agentLabel,
      active,
      agent,
      autoRetryMax,
      saveFailureData,
      runsOpen,
      router,
      sidebarHidden,
      shownLabel,
      stableShowRestored,
      shareOpen,
      openAbout,
      otherWorkflows,
      projectSlug,
      renaming,
      stableSaveNow,
      stableSaveSettings,
      saveSuccessData,
      settingsOpen,
      tags,
      timeout,
      workflow.name,
      workflow.projectTimezone,
      stablePublish,
      errorWorkflowId,
      stableExportFile,
      hasChanges,
      historyOpen,
      moveOpen,
      copyOpen,
      moveTargets,
      canvasEl,
      name,

      stableCommitRename,
      description,
      autoRetryWait,
    ],
  );

  // The background, the minimap and the zoom buttons of the canvas.
  const canvasControls = useMemo(
    () => (
      <>
        <Background />
        <AutoMiniMap />
        {/* On a phone the menu button sits in the bottom-left corner. */}
        <Controls
          className="max-md:mb-18!"
          showZoom={false}
          showFitView={false}
          showInteractive={false}
        >
          <Tooltip label={m.editor_zoom_in()} side="right">
            <ControlButton onClick={() => flowRef.current?.zoomIn()}>
              <HugeiconsIcon icon={PlusSignIcon} className="fill-none" />
            </ControlButton>
          </Tooltip>
          <Tooltip label={m.editor_zoom_out()} side="right">
            <ControlButton onClick={() => flowRef.current?.zoomOut()}>
              <HugeiconsIcon icon={MinusSignIcon} className="fill-none" />
            </ControlButton>
          </Tooltip>
          <Tooltip label={m.editor_fit_view()} side="right">
            <ControlButton onClick={fit}>
              <HugeiconsIcon icon={FullScreenIcon} className="fill-none" />
            </ControlButton>
          </Tooltip>
          <Tooltip label={m.editor_auto_arrange()} side="right">
            <ControlButton onClick={arrangeAndFit}>
              <HugeiconsIcon icon={WorkflowSquare10Icon} className="fill-none" />
            </ControlButton>
          </Tooltip>
        </Controls>
      </>
    ),
    [fit, arrangeAndFit],
  );

  // `selected` is null when the open node is gone from the graph, for example after an agent edit.
  const nodeOpen = selected !== null;
  // The add and run buttons over the canvas.
  const canvasOverlay = useMemo(
    () => (
      <>
        {/* The node dialog covers the canvas. The menu would show over its backdrop. */}
        <div
          className={cn(
            "absolute top-4 right-4 z-10 flex flex-col items-center gap-2",
            nodeOpen && "hidden",
          )}
        >
          <Button
            size="icon-lg"
            variant="outline"
            className="group rounded-full bg-card shadow-md hover:border-primary hover:bg-primary hover:text-primary-foreground"
            aria-label={m.editor_add_node()}
            title={m.editor_add_node_tab()}
            onClick={() => setAddOpen(true)}
          >
            <HugeiconsIcon icon={PlusSignIcon} />
          </Button>
          <Tooltip label={m.buildai_button()} side="left">
            <Button
              size="icon-sm"
              variant="outline"
              className="group rounded-full bg-card text-primary shadow-md hover:border-primary hover:bg-primary hover:text-primary-foreground"
              aria-label={m.buildai_button()}
              onClick={() => openBuildWithAi({ workflowId: workflow.id })}
            >
              <HugeiconsIcon icon={MagicWand01Icon} />
            </Button>
          </Tooltip>
        </div>
        <div className="absolute bottom-6 left-1/2 z-10 flex -translate-x-1/2 flex-col items-center gap-3 max-md:bottom-20">
          <div className="flex items-center rounded-full">
            <div
              className={cn(
                "grid transition-[grid-template-columns,opacity] duration-300 ease-out",
                listeningId ? "grid-cols-[0fr] opacity-0" : "grid-cols-[1fr] opacity-100",
              )}
              inert={!!listeningId}
            >
              <div className="flex items-center gap-2 overflow-hidden p-1 -m-1">
                {runActive ? (
                  <Button
                    size="icon-lg"
                    className="shrink-0 rounded-full shadow-md"
                    aria-label={m.editor_stop_workflow()}
                    title={m.editor_stop_workflow()}
                    onClick={stableStopRun}
                  >
                    <HugeiconsIcon icon={StopIcon} className="fill-current" />
                  </Button>
                ) : (
                  <Button
                    size="icon-lg"
                    className="shrink-0 rounded-full shadow-md"
                    aria-label={m.editor_execute_workflow()}
                    title={m.editor_execute_workflow()}
                    onClick={stableTestRun}
                  >
                    <HugeiconsIcon icon={PlayIcon} />
                  </Button>
                )}
                {!runActive && (runId || hasResults) && (
                  <Button
                    size="icon-lg"
                    variant="outline"
                    className="shrink-0 rounded-full bg-card shadow-md"
                    aria-label={m.editor_clear_results()}
                    title={m.editor_clear_results()}
                    onClick={stableClearResults}
                  >
                    <HugeiconsIcon icon={Delete02Icon} />
                  </Button>
                )}
              </div>
            </div>
            <div
              className={cn(
                "grid transition-[grid-template-columns,opacity] duration-300 ease-out",
                listeningId ? "grid-cols-[1fr] opacity-100" : "grid-cols-[0fr] opacity-0",
              )}
              inert={!listeningId}
            >
              <div className="overflow-hidden p-1 -m-1">
                <div
                  role="status"
                  className="flex w-[28rem] max-w-[calc(100vw-4rem)] items-center gap-3 whitespace-nowrap rounded-full border bg-card py-1.5 pr-1.5 pl-4 shadow-md"
                >
                  <span className="relative flex size-2 shrink-0">
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60" />
                    <span className="relative inline-flex size-2 rounded-full bg-primary" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span>{m.editor_listening()}</span>
                    {listeningId && testUrls[listeningId] && (
                      <code className="truncate text-muted-foreground text-xs">
                        {testUrls[listeningId]}
                      </code>
                    )}
                  </span>
                  <Button
                    size="icon-lg"
                    className="shrink-0 rounded-full"
                    aria-label={m.editor_stop_listening()}
                    title={m.editor_stop_listening()}
                    onClick={stableStopListening}
                  >
                    <HugeiconsIcon icon={StopIcon} className="fill-current" />
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </>
    ),
    [
      nodeOpen,
      listeningId,
      openBuildWithAi,
      runActive,
      runId,
      stableTestRun,
      testUrls,
      workflow.id,
      stableStopListening,
      stableStopRun,
      stableClearResults,
      hasResults,
    ],
  );

  // The add node panel.
  const addSheet = useMemo(
    () => (
      <Sheet
        modal={false}
        open={addOpen}
        onOpenChange={(open) => {
          setAddOpen(open);
          if (!open) {
            setAddQuery("");
            setAddApp(null);
            setInsertEdgeId(null);
            setAddFrom(null);
            setAddSupply(null);
            setAddBefore(null);
            setAddConsumer(null);
            setAddAt(null);
          }
          setAddActive(0);
        }}
      >
        <SheetContent container={canvasEl}>
          <SheetHeader className={cn(addApp && "md:bg-muted/50")}>
            {addApp ? (
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={m.editor_back_to_nodes()}
                  onClick={() => stableOpenApp(null)}
                >
                  <HugeiconsIcon icon={ArrowLeft01Icon} />
                </Button>
                {addAppEntry && (
                  <NodeIcon
                    name={addAppEntry.icon}
                    src={addAppEntry.iconUrl}
                    category={addAppEntry.category}
                    className="size-7 [&>svg]:size-4"
                  />
                )}
                <SheetTitle>{addApp}</SheetTitle>
              </div>
            ) : (
              <SheetTitle>{m.editor_add_node()}</SheetTitle>
            )}
            <Input
              autoFocus
              placeholder={
                addApp ? m.editor_search_app_nodes({ app: addApp }) : m.editor_search_nodes()
              }
              aria-label={m.editor_search_nodes()}
              value={addQuery}
              onChange={(event) => {
                setAddQuery(event.target.value);
                setAddActive(0);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  const step = event.key === "ArrowDown" ? 1 : -1;
                  const count = addFlat.length;
                  if (count) setAddActive((i) => (Math.min(i, count - 1) + step + count) % count);
                } else if (event.key === "Enter" && activeRow) {
                  event.preventDefault();
                  stablePickRow(activeRow);
                } else if (event.key === "Backspace" && addApp && !addQuery) {
                  event.preventDefault();
                  stableOpenApp(null);
                }
              }}
            />
          </SheetHeader>
          <div
            className={cn(
              "flex min-h-0 flex-1 flex-col overflow-y-auto",
              addApp ? "gap-3 pb-2" : "gap-4 p-2",
            )}
          >
            {addGroups.map(([category, rows]) => {
              const open = isCategoryOpen(category);
              return (
                <div key={category} className="flex flex-col">
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-expanded={open}
                    className={cn(
                      "flex items-center gap-1 text-left font-medium capitalize hover:bg-muted",
                      addApp ? "border-b px-4 py-2" : "rounded-lg px-2 py-1.5",
                    )}
                    onClick={() => stableToggleCategory(category)}
                  >
                    {!addApp && (
                      <HugeiconsIcon
                        icon={ArrowRight01Icon}
                        className={cn(
                          "size-4 text-muted-foreground transition-transform duration-150 ease-out",
                          open && "rotate-90",
                        )}
                      />
                    )}
                    {category} ({rows.length})
                    {addApp && category === "triggers" && (
                      <HugeiconsIcon
                        icon={FlashIcon}
                        className="size-3.5 fill-primary text-primary"
                      />
                    )}
                    {addApp && (
                      <HugeiconsIcon
                        icon={ArrowRight01Icon}
                        className={cn(
                          "ml-auto size-4 text-muted-foreground transition-transform duration-150 ease-out",
                          open ? "rotate-90" : "-rotate-90",
                        )}
                      />
                    )}
                  </button>
                  {open &&
                    rows.map((row) => {
                      const first = row.kind === "app" ? row.entries[0] : row.entry;
                      if (!first) return null;
                      const actions =
                        row.kind === "app"
                          ? row.entries
                              .filter((e) => e.category !== "trigger")
                              .reduce((sum, e) => sum + (e.actions?.length ?? 1), 0)
                          : 0;
                      const triggers = row.kind === "app" ? row.entries.length - actions : 0;
                      return (
                        <button
                          key={row.key}
                          id={`add-node-${row.key}`}
                          type="button"
                          tabIndex={-1}
                          className={cn(
                            "flex items-center text-left hover:bg-muted",
                            addApp ? "gap-2.5 px-4 py-1.5" : "gap-3 rounded-lg px-2 py-2",
                            row.key === activeKey && "bg-muted",
                          )}
                          onMouseMove={() => {
                            const i = addFlat.findIndex((r) => r.key === row.key);
                            if (i >= 0) setAddActive(i);
                          }}
                          onClick={() => stablePickRow(row)}
                        >
                          <NodeIcon
                            name={first.icon}
                            src={first.iconUrl}
                            category={first.category}
                            className={addApp ? "size-6 [&>svg]:size-4" : "size-9 [&>svg]:size-5"}
                          />
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="flex items-center gap-2">
                              {row.kind === "app"
                                ? row.app
                                : (row.action?.label ?? row.entry.label)}
                              {row.kind === "node" && row.entry.category === "trigger" && (
                                <HugeiconsIcon
                                  icon={FlashIcon}
                                  className="size-3.5 fill-primary text-primary"
                                />
                              )}
                            </span>
                            {row.kind === "app" ? (
                              <span className="text-muted-foreground">
                                {[
                                  actions > 0 &&
                                    `${actions} ${actions === 1 ? "action" : "actions"}`,
                                  triggers > 0 &&
                                    `${triggers} ${triggers === 1 ? "trigger" : "triggers"}`,
                                ]
                                  .filter(Boolean)
                                  .join(", ")}
                              </span>
                            ) : (
                              !addApp &&
                              row.entry.description && (
                                <span className="text-muted-foreground">
                                  {row.entry.description}
                                </span>
                              )
                            )}
                          </span>
                          {row.kind === "app" && (
                            <HugeiconsIcon
                              icon={ArrowRight01Icon}
                              className="size-4 text-muted-foreground"
                            />
                          )}
                        </button>
                      );
                    })}
                </div>
              );
            })}
            {/* The packages that are not installed have no supply kinds to filter by. */}
            {!addApp && !addSupply && !addConsumer && (
              <AvailableNodePackages
                query={addQuery}
                onInstalled={() => setCatalogTick((tick) => tick + 1)}
                showEmpty={addGroups.length === 0}
              />
            )}
            {addGroups.length === 0 && (addApp || addSupply || addConsumer) && (
              <p className="px-2 text-muted-foreground">{m.editor_no_nodes_found()}</p>
            )}
          </div>
        </SheetContent>
      </Sheet>
    ),
    [
      addGroups,

      addApp,
      addAppEntry,
      addConsumer,
      stableToggleCategory,
      stableOpenApp,
      addOpen,
      isCategoryOpen,
      addQuery,

      canvasEl,
      addSupply,

      stablePickRow,
      activeRow,
      addFlat,
      activeKey,
    ],
  );

  return (
    <VariablesContext.Provider value={variables}>
      <CredentialsContext.Provider value={credentialHints}>
        <ResumeNamesContext.Provider value={resumeNames}>
          <NodeNamesContext.Provider value={nodeNames}>
            <NodeOutputsContext.Provider value={nodeOutputs}>
              <InputDataContext.Provider value={inputData}>
                <div data-editor className="flex h-svh min-w-0 flex-col overflow-hidden">
                  {toolbar}
                  <div className="flex min-h-0 flex-1">
                    <div ref={setCanvasEl} className="relative min-w-0 flex-1 overflow-clip">
                      {/* While an AI agent works, a soft glow marks the canvas that it changes. */}
                      <div
                        aria-hidden="true"
                        className={cn(
                          "pointer-events-none absolute inset-0 z-20 transition-opacity ease-out",
                          agent ? "opacity-100 duration-300" : "opacity-0 duration-200",
                        )}
                      >
                        <div className="absolute inset-0 animate-[agent-glow_2.4s_ease-in-out_infinite] shadow-[inset_0_0_32px_6px_color-mix(in_oklch,var(--primary)_40%,transparent),inset_0_0_0_1px_color-mix(in_oklch,var(--primary)_45%,transparent)] motion-reduce:animate-none" />
                      </div>
                      <EdgeCountContext.Provider value={edgeCountStore}>
                        <NodeStatusContext.Provider value={statusStore}>
                          <EditorActionsContext.Provider value={editorActions}>
                            <ReactFlow
                              nodes={nodes}
                              edges={edges}
                              nodeTypes={nodeTypes}
                              edgeTypes={edgeTypes}
                              onNodesChange={onNodesChange}
                              onEdgesChange={onEdgesChange}
                              onConnect={onConnect}
                              onConnectEnd={onConnectEnd}
                              // The plus button of a port is a handle. A click opens its menu, not a connection.
                              connectOnClick={false}
                              isValidConnection={isValidConnection}
                              onNodeDoubleClick={onNodeDoubleClick}
                              connectionLineComponent={ZerodotConnectionLine}
                              defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
                              zoomOnDoubleClick={false}
                              // Drag selects. Hold Space, Cmd or Ctrl to pan. Middle or right button pans too.
                              selectionOnDrag
                              panOnDrag={PAN_ON_DRAG}
                              panActivationKeyCode={PAN_ACTIVATION_KEYS}
                              onInit={onFlowInit}
                              onlyRenderVisibleElements={nodes.length > 150}
                              fitView
                              fitViewOptions={FIT_VIEW_OPTIONS}
                              className="fit-reveal"
                              proOptions={PRO_OPTIONS}
                            >
                              <FlowReveal />
                              {canvasControls}
                            </ReactFlow>
                            {nodes.length === 0 && (
                              <div className="pointer-events-none absolute inset-0 grid place-items-center">
                                <button
                                  type="button"
                                  onClick={() => setAddOpen(true)}
                                  className="pointer-events-auto flex flex-col items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"
                                >
                                  <span className="grid size-24 place-items-center rounded-xl border-2 border-dashed bg-card">
                                    <HugeiconsIcon
                                      icon={PlusSignIcon}
                                      className="size-8 fill-none"
                                    />
                                  </span>
                                  {m.editor_add_first_step()}
                                </button>
                              </div>
                            )}
                          </EditorActionsContext.Provider>
                        </NodeStatusContext.Provider>
                      </EdgeCountContext.Provider>
                      {pasteReport && (
                        <PasteImportPopup
                          report={pasteReport}
                          onInstalled={onPastePackageInstalled}
                          onPlaceholders={applyPastePlaceholders}
                          onClose={() => setPasteReport(null)}
                        />
                      )}
                      {canvasOverlay}
                    </div>
                  </div>
                  {addSheet}
                  <NodeDialog
                    tables={tables}
                    workflows={otherWorkflows}
                    defaultTimezone={defaultTimezone}
                    projectSlug={projectSlug}
                    credentials={credentials}
                    onCredentialCreated={onCredentialCreated}
                    node={selected}
                    hasInput={
                      selected !== null &&
                      edges.some((e) => e.target === selected.id && !isSupplyFlowEdge(e))
                    }
                    asTool={
                      selected !== null &&
                      edges.some((e) => e.source === selected.id && isSupplyFlowEdge(e)) &&
                      suppliesOf(
                        catalogByType.get(selected.data.graphNode.type) ?? {},
                        selected.data.graphNode.config,
                      ) === undefined
                    }
                    inputPorts={selectedInputPorts}
                    io={selectedIo}
                    webhookUrl={webhookUrl}
                    testUrl={selected ? (testUrls[selected.id] ?? null) : null}
                    listening={selected !== null && listeningId === selected.id}
                    onListen={onListen}
                    onStopListen={onStopListen}
                    // Listening goes on after the dialog closes. The node shows it on the canvas.
                    onClose={onCloseDialog}
                    onChange={onChangeSelected}
                    onExecuteStep={onExecuteStep}
                    onRunToHere={onRunToHere}
                    busy={runStatus === "queued" || runStatus === "running"}
                  />
                </div>
              </InputDataContext.Provider>
            </NodeOutputsContext.Provider>
          </NodeNamesContext.Provider>
        </ResumeNamesContext.Provider>
      </CredentialsContext.Provider>
    </VariablesContext.Provider>
  );
}
