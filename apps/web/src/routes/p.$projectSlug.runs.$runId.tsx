// SPDX-License-Identifier: AGPL-3.0-only

import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Background, Controls, ReactFlow } from "@xyflow/react";
import { inputPortsOf, suppliesOf } from "@zerodot/engine";
import { registry } from "@zerodot/nodes";
import { Badge, Button } from "@zerodot/ui";
import "@xyflow/react/dist/style.css";
import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import { NodeDialog } from "../components/editor/node-dialog";
import {
  EditorActionsContext,
  NodeStatusContext,
  ZerodotNode,
} from "../components/editor/zerodot-node";
import { FlowReveal } from "../components/flow-reveal";
import { StatusLabel } from "../components/status-dot";
import {
  addServerCatalog,
  catalogByType,
  isSupplyFlowEdge,
  type NodeRunStatus,
  parseGraph,
  toFlow,
  withSupplyStatuses,
} from "../lib/flow";
import { formatDuration, formatTime } from "../lib/format";
import { m } from "../lib/i18n";
import { createKeyedStore } from "../lib/keyed-store";
import { useRefreshOnEvents } from "../lib/use-event-source";
import { getExtraCatalogFn, getRunFn, listWorkflowsFn, retryRunFn } from "../server/fns";
import { listCredentialsFn } from "../server/settings-fns";
import { listTablesFn } from "../server/table-fns";

export const Route = createFileRoute("/p/$projectSlug/runs/$runId")({
  head: () => ({ meta: [{ title: "Run · zerodot" }] }),
  loader: async ({ params }) => {
    const data = { projectSlug: params.projectSlug };
    const [run, credentials, tables, workflows, extra] = await Promise.all([
      getRunFn({ data: { ...data, runId: params.runId } }),
      listCredentialsFn({ data }),
      listTablesFn({ data }),
      listWorkflowsFn({ data }),
      getExtraCatalogFn(),
    ]);
    addServerCatalog(extra);
    return { ...run, credentials, tables, workflows, extra };
  },
  component: RunDetail,
});

const nodeTypes = { zerodot: ZerodotNode };
/** The line colors and the fit are the same for each render, so they live here. */
const DEFAULT_EDGE_OPTIONS = {
  style: { strokeWidth: 2, stroke: "var(--color-muted-foreground)" },
};
const FIT_VIEW_OPTIONS = { minZoom: 1.307, maxZoom: 1.307, padding: 0.3 };
const CONTROLS_FIT_VIEW_OPTIONS = { maxZoom: 1, padding: 1 };
const PRO_OPTIONS = { hideAttribution: true };
const NODE_STATUSES: string[] = ["running", "waiting", "succeeded", "failed", "skipped"];

function RunDetail() {
  const { run, graph, results, credentials, tables, workflows, extra } = Route.useLoaderData();
  // The loader runs on the server for a full page load. The browser gets the extra nodes here.
  addServerCatalog(extra);
  const { projectSlug, runId } = Route.useParams();
  const navigate = useNavigate();
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);

  /** Make a new run that goes on from the failed node, then open it. */
  async function retry() {
    setRetrying(true);
    setRetryError(null);
    try {
      const result = await retryRunFn({ data: { projectSlug, runId } });
      await navigate({
        to: "/p/$projectSlug/runs/$runId",
        params: { projectSlug, runId: result.runId },
      });
    } catch (error) {
      setRetryError(error instanceof Error ? error.message : m.run_could_not_retry());
    } finally {
      setRetrying(false);
    }
  }
  const live = run.status === "queued" || run.status === "running" || run.status === "waiting";
  useRefreshOnEvents(
    live ? `/api/p/${projectSlug}/runs/${runId}/events` : null,
    [
      "run.started",
      "run.waiting",
      "node.started",
      "node.waiting",
      "node.succeeded",
      "node.failed",
      "node.skipped",
      "run.finished",
    ],
    250,
  );

  // The last attempt of each node is the one that counts.
  const latest = new Map<string, (typeof results)[number]>();
  for (const result of results) {
    const current = latest.get(result.nodeId);
    if (!current || result.attempt > current.attempt) latest.set(result.nodeId, result);
  }
  const statuses: Record<string, NodeRunStatus> = {};
  for (const [nodeId, result] of latest) {
    if (NODE_STATUSES.includes(result.status)) statuses[nodeId] = result.status as NodeRunStatus;
  }

  const flow = useMemo(() => toFlow(parseGraph(graph)), [graph]);

  // Double click opens the node as in the editor, with the data of this run.
  const [openId, setOpenId] = useState<string | null>(null);
  const openNode = flow.nodes.find((n) => n.id === openId) ?? null;
  const openResult = openId ? latest.get(openId) : undefined;
  const openGraphNode = openNode?.data.graphNode;
  const openDefinition = openGraphNode && registry.get(openGraphNode.type);
  const openEntry = openGraphNode && catalogByType.get(openGraphNode.type);

  // Each node reads only its own status from this store.
  const [statusStore] = useState(() => createKeyedStore<NodeRunStatus>());
  useLayoutEffect(() => {
    statusStore.set(withSupplyStatuses(statuses, flow.edges));
  });
  const actions = useMemo(() => ({ addAfter: () => {}, openNode: setOpenId, readOnly: true }), []);
  const onNodeDoubleClick = useCallback(
    (_: unknown, node: { id: string }) => setOpenId(node.id),
    [],
  );

  const runError = run.error && !run.error.nodeId ? run.error.message : null;

  return (
    <div data-editor className="flex h-svh min-w-0 flex-col overflow-hidden">
      <header className="flex flex-col gap-1 border-b px-4 py-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Link
            to="/p/$projectSlug/runs"
            params={{ projectSlug }}
            className="text-muted-foreground hover:text-foreground"
          >
            Runs
          </Link>
          <span className="text-muted-foreground">/</span>
          <h1 className="min-w-0 truncate font-semibold">{run.workflowName}</h1>
          {run.mode === "test" && <Badge variant="secondary">test</Badge>}
          <StatusLabel status={run.status} />
          <span className="text-muted-foreground">
            {formatTime(run.startedAt ?? run.createdAt)} ·{" "}
            {formatDuration(run.startedAt, run.finishedAt)} · {run.triggerName ?? run.triggerType}
          </span>
          <div className="ml-auto flex gap-2">
            {run.status === "failed" && (
              <Button variant="outline" size="sm" disabled={retrying} onClick={retry}>
                Retry from failed node
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={
                <Link
                  to="/p/$projectSlug/workflows/$workflowId"
                  params={{ projectSlug, workflowId: run.workflowId }}
                />
              }
            >
              Edit workflow
            </Button>
          </div>
        </div>
        {/* A node error shows on that node. Only an error of the whole run shows here. */}
        {(runError || retryError) && (
          <p role="alert" className="text-destructive">
            {retryError ?? runError}
          </p>
        )}
      </header>
      <div className="relative min-h-0 flex-1">
        <NodeStatusContext.Provider value={statusStore}>
          <EditorActionsContext.Provider value={actions}>
            <ReactFlow
              nodes={flow.nodes}
              edges={flow.edges}
              nodeTypes={nodeTypes}
              nodesDraggable={false}
              nodesConnectable={false}
              onNodeDoubleClick={onNodeDoubleClick}
              // The zoom handler stops the double click before the node gets it.
              zoomOnDoubleClick={false}
              defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
              fitView
              fitViewOptions={FIT_VIEW_OPTIONS}
              className="fit-reveal"
              proOptions={PRO_OPTIONS}
            >
              <FlowReveal />
              <Background />
              <Controls showInteractive={false} fitViewOptions={CONTROLS_FIT_VIEW_OPTIONS} />
            </ReactFlow>
          </EditorActionsContext.Provider>
        </NodeStatusContext.Provider>
        <p className="pointer-events-none absolute right-4 bottom-4 text-muted-foreground">
          Double click a node to see its data
        </p>
      </div>
      <NodeDialog
        readOnly
        tables={tables}
        workflows={workflows
          .filter((w) => w.id !== run.workflowId)
          .map((w) => ({ id: w.id, name: w.name }))}
        defaultTimezone={run.timezone}
        projectSlug={projectSlug}
        credentials={credentials}
        onCredentialCreated={() => {}}
        node={openNode}
        hasInput={flow.edges.some((e) => e.target === openId && !isSupplyFlowEdge(e))}
        asTool={
          openGraphNode !== undefined &&
          flow.edges.some((e) => e.source === openId && isSupplyFlowEdge(e)) &&
          suppliesOf(openEntry ?? {}, openGraphNode.config) === undefined
        }
        inputPorts={
          openGraphNode && openDefinition?.join
            ? inputPortsOf(openDefinition, openGraphNode.config).map((port) => ({
                port,
                connected: flow.edges.some(
                  (e) => e.target === openId && (e.targetHandle ?? "in") === port,
                ),
              }))
            : null
        }
        io={
          openResult && {
            input: openResult.input ?? undefined,
            output: openResult.output ?? undefined,
            port: openResult.port,
            error: openResult.error ?? undefined,
            logs: openResult.logs,
          }
        }
        webhookUrl={null}
        testUrl={null}
        listening={false}
        onListen={() => {}}
        onStopListen={() => {}}
        onClose={() => setOpenId(null)}
        onChange={() => {}}
        onExecuteStep={() => {}}
        busy={false}
      />
    </div>
  );
}
