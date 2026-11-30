// SPDX-License-Identifier: AGPL-3.0-only

import {
  ArrowDown01Icon,
  Cancel01Icon,
  Clock01Icon,
  Copy01Icon,
  Delete02Icon,
  Download01Icon,
  FileImportIcon,
  FolderTransferIcon,
  LinkSquare02Icon,
  MagicWand01Icon,
  MoreVerticalIcon,
  PlusSignIcon,
  Share08Icon,
  WorkflowSquare10Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { createFileRoute, Link, redirect, useRouter } from "@tanstack/react-router";
import {
  Badge,
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
  Switch,
  toast,
} from "@zerodot/ui";
import { Bar, BarChart, BarXAxis, ChartTooltip, Grid, LineSparkline } from "@zerodot/ui/charts";
import { type ReactNode, useEffect, useState } from "react";
import { ConfirmDialog } from "../components/confirm-dialog";
import { ImportDialog, type ImportResult } from "../components/import-dialog";
import { MoveDialog } from "../components/move-dialog";
import { useProjectSidebar } from "../components/project-sidebar-context";
import { ShareDialog } from "../components/share-dialog";
import { FEED_TOOLTIP, TooltipPanel } from "../components/tooltip-panel";
import { formatAge } from "../lib/admin-format";
import { m } from "../lib/i18n";
import { formatMs, formatPercent } from "../lib/insights";
import {
  createWorkflowFn,
  deleteWorkflowFn,
  duplicateWorkflowFn,
  exportWorkflowFn,
  listWorkflowsFn,
  setActiveFn,
} from "../server/fns";
import { getInsightsFn } from "../server/insights-fns";

export const Route = createFileRoute("/p/$projectSlug/workflows/")({
  head: () => ({ meta: [{ title: m.title_page({ page: m.workflows_title() }) }] }),
  validateSearch: (raw: Record<string, unknown>): { all?: true } => ({
    all: raw.all === true || raw.all === "true" ? true : undefined,
  }),
  loaderDeps: ({ search }) => ({ all: search.all }),
  loader: async ({ params, deps }) => {
    const workflows = await listWorkflowsFn({ data: { projectSlug: params.projectSlug } });
    // Open the canvas of the latest workflow. With none, or when asked for all, show the list.
    const [latest] = workflows;
    if (latest && !deps.all) {
      throw redirect({
        to: "/p/$projectSlug/workflows/$workflowId",
        params: { projectSlug: params.projectSlug, workflowId: latest.id },
      });
    }
    // The glance is optional. The list still shows when the stats fail.
    const insights = await getInsightsFn({
      data: { projectSlug: params.projectSlug, range: "24h", workflowIds: [], includeTest: false },
    }).catch(() => null);
    return { workflows, insights };
  },
  component: Workflows,
});

type View = "all" | "active" | "inactive" | "failing";
type SortKey = "name" | "runs" | "failed" | "recent";

/** Functions, not constants: the labels depend on the locale of the request. */
const getViews = (): { value: View; label: string }[] => [
  { value: "all", label: m.workflows_view_all() },
  { value: "active", label: m.workflows_view_active() },
  { value: "inactive", label: m.workflows_view_inactive() },
  { value: "failing", label: m.workflows_view_failing() },
];
const getSorts = (): { value: SortKey; label: string }[] => [
  { value: "name", label: m.workflows_sort_name() },
  { value: "runs", label: m.workflows_sort_runs() },
  { value: "failed", label: m.workflows_sort_failed() },
  { value: "recent", label: m.workflows_sort_recent() },
];

const hourLabel = (d: Date) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function Stat({
  label,
  value,
  hint,
  bad,
}: {
  label: string;
  value: string;
  hint?: string;
  bad?: boolean;
}) {
  return (
    <div className="flex flex-col gap-0.5 p-4">
      <span className="text-muted-foreground">{label}</span>
      <span className={`text-lg font-semibold tabular-nums ${bad ? "text-destructive" : ""}`}>
        {value}
      </span>
      <span className="min-h-lh text-muted-foreground">{hint}</span>
    </div>
  );
}

function ChartCard({
  title,
  legend,
  children,
}: {
  title: string;
  legend: { label: string; swatch: string }[];
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">{title}</h2>
        <ul className="flex gap-3 text-muted-foreground">
          {legend.map((l) => (
            <li key={l.label} className="flex items-center gap-1.5">
              <span aria-hidden="true" className={`size-2 rounded-sm ${l.swatch}`} />
              {l.label}
            </li>
          ))}
        </ul>
      </div>
      {children}
    </section>
  );
}

function Glance({ children }: { children: ReactNode }) {
  return (
    <section
      aria-label={m.workflows_glance_label()}
      className="grid grid-cols-2 divide-x divide-y overflow-hidden rounded-xl border sm:grid-flow-col sm:auto-cols-fr sm:divide-y-0"
    >
      {children}
    </section>
  );
}

function Workflows() {
  const { workflows, insights } = Route.useLoaderData();
  const { projectSlug } = Route.useParams();
  const { project, projects } = Route.useRouteContext();
  const { openBuildWithAi } = useProjectSidebar();
  const router = useRouter();
  const VIEWS = getViews();
  const SORTS = getSorts();
  const [pending, setPending] = useState(false);
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState<ImportResult | null>(null);
  const [sharing, setSharing] = useState<{ id: string; name: string } | null>(null);
  const [toDelete, setToDelete] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState<{ id: string; name: string }[] | null>(null);
  const [selecting, setSelecting] = useState(false);
  const targets = projects.filter((p) => p.slug !== projectSlug);

  const [query, setQuery] = useState("");
  const [view, setView] = useState<View>("all");
  const [sort, setSort] = useState<SortKey>("name");
  // What the user just switched, until the loader sends fresh data.
  const [override, setOverride] = useState<Record<string, boolean>>({});
  const isActive = (w: { id: string; active: boolean }) => override[w.id] ?? w.active;

  async function onToggle(id: string, next: boolean, published: boolean) {
    if (next && !published) {
      toast.warning(m.workflows_publish_first());
      return;
    }
    setOverride((prev) => ({ ...prev, [id]: next }));
    try {
      await setActiveFn({ data: { projectSlug, workflowId: id, active: next } });
      await router.invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : m.workflows_change_state_failed());
    } finally {
      setOverride((prev) => {
        const { [id]: _done, ...rest } = prev;
        return rest;
      });
    }
  }

  async function onDuplicate(id: string, name: string) {
    try {
      await duplicateWorkflowFn({
        data: {
          projectSlug,
          workflowId: id,
          name: m.workflows_copy_suffix({ name }).slice(0, 120),
        },
      });
      await router.invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : m.workflows_duplicate_failed());
    }
  }

  async function onExport(id: string, name: string) {
    try {
      const file = await exportWorkflowFn({ data: { projectSlug, workflowId: id } });
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `${name.replace(/[^\w-]+/g, "-")}.zerodot.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : m.workflows_export_failed());
    }
  }

  async function onDelete(id: string) {
    setDeleting(true);
    try {
      await deleteWorkflowFn({ data: { projectSlug, workflowId: id } });
      await router.invalidate();
      setToDelete(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : m.workflows_delete_failed());
    } finally {
      setDeleting(false);
    }
  }

  const kpis = insights?.kpis.current;
  const rows = new Map((insights?.table ?? []).map((r) => [r.workflowId, r]));
  const activeCount = workflows.filter(isActive).length;
  const now = Date.now();

  const matches = (w: (typeof workflows)[number], v: View) =>
    v === "all" ||
    (v === "active" && isActive(w)) ||
    (v === "inactive" && !isActive(w)) ||
    (v === "failing" && (rows.get(w.id)?.failed ?? 0) > 0);
  const needle = query.trim().toLowerCase();
  const visible = workflows
    .filter(
      (w) =>
        matches(w, view) &&
        (!needle ||
          w.name.toLowerCase().includes(needle) ||
          w.tags.some((t) => t.toLowerCase().includes(needle))),
    )
    .sort((a, b) => {
      const ra = rows.get(a.id);
      const rb = rows.get(b.id);
      switch (sort) {
        case "runs":
          return (rb?.runs ?? 0) - (ra?.runs ?? 0) || a.name.localeCompare(b.name);
        case "failed":
          return (rb?.failed ?? 0) - (ra?.failed ?? 0) || a.name.localeCompare(b.name);
        case "recent":
          return (
            (rb?.lastRunAt?.getTime() ?? 0) - (ra?.lastRunAt?.getTime() ?? 0) ||
            a.name.localeCompare(b.name)
          );
        default:
          return a.name.localeCompare(b.name);
      }
    });

  const visibleIds = visible.map((w) => w.id);
  const chosen = visible.filter((w) => selected.has(w.id));
  const allChosen = visible.length > 0 && chosen.length === visible.length;
  const toggleOne = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const toggleAll = (on: boolean) => setSelected(on ? new Set(visibleIds) : new Set());
  const stopSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
  };
  const canSelect = targets.length > 0 && visible.length > 0;

  // Escape leaves select mode, unless a dialog is open (the dialog takes Escape).
  useEffect(() => {
    if (!selecting || moving) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setSelecting(false);
      setSelected(new Set());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selecting, moving]);

  const series = insights?.series ?? [];
  // A flat line for a workflow that did not run, so the rows stay aligned.
  const idleTrend = series.length > 1 ? series.map(() => 0) : [0, 0];
  const chartData = series.map((p) => ({
    name: hourLabel(p.bucket),
    succeeded: p.succeeded,
    failed: p.failed,
    other: Math.max(0, p.runs - p.succeeded - p.failed),
    seconds: p.avgMs === null ? 0 : Math.round(p.avgMs / 1000),
    ms: p.avgMs ?? 0,
  }));

  async function onImported(result: ImportResult) {
    setImporting(false);
    setImported(result);
    await router.invalidate();
  }

  /** The AI panel is not on this page. Make a workflow, open it, then open the panel there. */
  async function onBuildWithAi() {
    const id = await onCreate();
    // The editor sets the open workflow, so the panel follows it.
    if (id) openBuildWithAi();
  }

  /** Creates a workflow with a free default name. One renames it in the editor. */
  async function onCreate(): Promise<string | undefined> {
    const taken = new Set(workflows.map((w) => w.name));
    const untitled = m.workflows_untitled();
    let name: string = untitled;
    for (let i = 2; taken.has(name); i++) name = `${untitled} ${i}`;
    setPending(true);
    try {
      const created = await createWorkflowFn({ data: { projectSlug, name } });
      await router.navigate({
        to: "/p/$projectSlug/workflows/$workflowId",
        params: { projectSlug, workflowId: created.id },
      });
      return created.id;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : m.workflows_create_failed());
      return undefined;
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col">
          <h1 className="text-lg font-semibold">
            <span className="text-muted-foreground">{project.name} / </span>
            {m.workflows_title()}
          </h1>
          <span className="text-muted-foreground">
            {m.workflows_total_active({ total: workflows.length, active: activeCount })}
          </span>
        </div>
        <div className="flex">
          <Button
            type="button"
            className="rounded-r-none"
            disabled={pending}
            onClick={() => void onCreate()}
          >
            {pending ? <Spinner /> : <HugeiconsIcon icon={PlusSignIcon} />}
            {m.workflows_new()}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="icon"
                  className="rounded-l-none border-l border-primary-foreground/20"
                />
              }
              aria-label={m.workflows_options()}
              title={m.workflows_options()}
            >
              <HugeiconsIcon icon={ArrowDown01Icon} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onClick={() => {
                  setImported(null);
                  setImporting(true);
                }}
              >
                <HugeiconsIcon icon={FileImportIcon} />
                {m.workflows_import()}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={pending} onClick={() => void onBuildWithAi()}>
                <HugeiconsIcon icon={MagicWand01Icon} />
                {m.buildai_button()}
              </DropdownMenuItem>
              {canSelect && (
                <DropdownMenuItem onClick={() => setSelecting(true)}>
                  <HugeiconsIcon icon={FolderTransferIcon} />
                  {m.workflows_move_workflows()}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {kpis && (
        <Glance>
          <Stat
            label={m.workflows_stat_runs()}
            value={kpis.runs.toLocaleString()}
            hint={m.workflows_stat_ok({ count: kpis.succeeded })}
          />
          <Stat
            label={m.workflows_stat_failure_rate()}
            value={kpis.failureRate === null ? "–" : formatPercent(kpis.failureRate)}
            hint={m.workflows_stat_failed({ count: kpis.failed })}
            bad={kpis.failed > 0 && (kpis.failureRate ?? 0) > 0.1}
          />
          <Stat
            label={m.workflows_stat_avg()}
            value={kpis.avgMs === null ? "–" : formatMs(kpis.avgMs)}
            hint={m.workflows_stat_finished()}
          />
          <Stat
            label={m.workflows_stat_p95()}
            value={kpis.p95Ms === null ? "–" : `~${formatMs(kpis.p95Ms)}`}
            hint={m.workflows_stat_finished()}
          />
        </Glance>
      )}

      {chartData.length > 1 && (kpis?.runs ?? 0) > 0 && (
        <div className="grid gap-3 lg:grid-cols-2">
          <ChartCard
            title={m.workflows_chart_runs_hour()}
            legend={[
              { label: m.workflows_legend_succeeded(), swatch: "bg-emerald-500" },
              { label: m.workflows_legend_failed(), swatch: "bg-red-500" },
              { label: m.workflows_legend_other(), swatch: "bg-foreground/70" },
            ]}
          >
            <BarChart
              data={chartData}
              xDataKey="name"
              stacked
              aspectRatio="2.2 / 1"
              aria-label={m.workflows_chart_runs_label({
                succeeded: kpis?.succeeded ?? 0,
                failed: kpis?.failed ?? 0,
              })}
            >
              <Grid horizontal />
              <Bar dataKey="succeeded" fill="var(--chart-positive)" />
              <Bar dataKey="failed" fill="var(--chart-negative)" />
              <Bar dataKey="other" fill="var(--chart-foreground-muted)" />
              <BarXAxis maxLabels={6} />
              <ChartTooltip
                {...FEED_TOOLTIP}
                content={({ point }) => (
                  <TooltipPanel
                    title={String(point.name)}
                    rows={[
                      {
                        key: "ok",
                        label: m.workflows_legend_succeeded(),
                        value: String(point.succeeded),
                        color: "var(--chart-positive)",
                      },
                      {
                        key: "bad",
                        label: m.workflows_legend_failed(),
                        value: String(point.failed),
                        color: "var(--chart-negative)",
                      },
                      {
                        key: "other",
                        label: m.workflows_legend_other(),
                        value: String(point.other),
                        color: "var(--chart-foreground-muted)",
                      },
                    ]}
                  />
                )}
              />
            </BarChart>
          </ChartCard>
          <ChartCard
            title={m.workflows_chart_avg_hour()}
            legend={[{ label: m.workflows_legend_seconds(), swatch: "bg-foreground/70" }]}
          >
            <BarChart
              data={chartData}
              xDataKey="name"
              aspectRatio="2.2 / 1"
              aria-label={m.workflows_chart_avg_label()}
            >
              <Grid horizontal />
              <Bar dataKey="seconds" fill="var(--chart-foreground-muted)" />
              <BarXAxis maxLabels={6} />
              <ChartTooltip
                {...FEED_TOOLTIP}
                content={({ point }) => (
                  <TooltipPanel
                    title={String(point.name)}
                    rows={[
                      {
                        key: "s",
                        label: m.workflows_legend_average(),
                        value: formatMs(Number(point.ms)),
                        color: "var(--chart-foreground-muted)",
                      },
                    ]}
                  />
                )}
              />
            </BarChart>
          </ChartCard>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label={m.workflows_filter_label()} className="flex gap-1">
          {VIEWS.map((o) => {
            const on = o.value === view;
            const count = workflows.filter((w) => matches(w, o.value)).length;
            return (
              <button
                key={o.value}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setView(o.value)}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 transition-colors duration-150 ease-out hover:text-foreground ${on ? "bg-muted font-medium text-foreground" : "text-muted-foreground"}`}
              >
                {o.label}
                <span
                  className={`tabular-nums ${o.value === "failing" && count > 0 ? "text-destructive" : "text-muted-foreground"}`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={m.workflows_search_placeholder()}
            aria-label={m.workflows_search_label()}
            className="min-w-0 flex-1 sm:w-48 sm:flex-none"
          />
          <Select
            items={SORTS}
            value={sort}
            onValueChange={(v) => {
              const next = SORTS.find((o) => o.value === v);
              if (next) setSort(next.value);
            }}
          >
            <SelectTrigger aria-label={m.workflows_sort_label()} className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORTS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {imported && (
        <div role="status" className="relative flex flex-col gap-1 rounded-lg border p-3 pr-10">
          <button
            type="button"
            aria-label={m.common_dismiss()}
            onClick={() => setImported(null)}
            className="absolute top-2 right-2 grid size-7 place-items-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
          >
            <HugeiconsIcon icon={Cancel01Icon} className="size-4" />
          </button>
          <span>
            {m.workflows_imported_before()}{" "}
            <Link
              to="/p/$projectSlug/workflows/$workflowId"
              params={{ projectSlug, workflowId: imported.id }}
              className="font-medium"
            >
              {imported.name}
            </Link>{" "}
            {m.workflows_imported_after()}
          </span>
          {imported.missingVariables.length > 0 && (
            <span className="text-muted-foreground">
              {m.workflows_missing_variables({ names: imported.missingVariables.join(", ") })}{" "}
              <Link to="/p/$projectSlug/variables" params={{ projectSlug }} className="font-medium">
                {m.workflows_create_them()}
              </Link>{" "}
              {m.workflows_before_run()}
            </span>
          )}
          {imported.clearedCredentials.length > 0 && (
            <span className="text-muted-foreground">
              {m.workflows_pick_credential({ names: imported.clearedCredentials.join(", ") })}
            </span>
          )}
        </div>
      )}

      {workflows.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={WorkflowSquare10Icon} />
            </EmptyMedia>
            <EmptyTitle>{m.workflows_empty_title()}</EmptyTitle>
            <EmptyDescription>{m.workflows_empty_text()}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button type="button" disabled={pending} onClick={() => void onCreate()}>
              {pending ? <Spinner /> : <HugeiconsIcon icon={PlusSignIcon} />}
              {m.workflows_new()}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => void onBuildWithAi()}
            >
              <HugeiconsIcon icon={MagicWand01Icon} />
              {m.buildai_button()}
            </Button>
          </EmptyContent>
        </Empty>
      ) : visible.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{m.workflows_no_match_title()}</EmptyTitle>
            <EmptyDescription>{m.workflows_no_match_text()}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="flex flex-col gap-2">
          <ul className="divide-y overflow-hidden rounded-xl border">
            {visible.map((w) => {
              const row = rows.get(w.id);
              const on = isActive(w);
              const trend = row?.trend ?? idleTrend;
              const ran = (row?.runs ?? 0) > 0;
              return (
                <li
                  key={w.id}
                  className={`group flex items-center transition-colors hover:bg-muted/50 ${selecting && selected.has(w.id) ? "bg-muted/50" : ""}`}
                >
                  {selecting && (
                    <Checkbox
                      aria-label={m.workflows_select_one({ name: w.name })}
                      className="ml-5"
                      checked={selected.has(w.id)}
                      onCheckedChange={(next) => toggleOne(w.id, next)}
                    />
                  )}
                  <Link
                    to="/p/$projectSlug/workflows/$workflowId"
                    params={{ projectSlug, workflowId: w.id }}
                    className="flex min-w-0 flex-1 items-center justify-between gap-6 py-4 pl-5"
                    onClick={(event) => {
                      // In select mode a click on the row selects it and does not open it.
                      if (!selecting) return;
                      event.preventDefault();
                      toggleOne(w.id, !selected.has(w.id));
                    }}
                  >
                    <span className="flex min-w-0 flex-col gap-1.5">
                      <span className="flex items-center gap-2">
                        <span
                          role="img"
                          aria-label={
                            on ? m.workflows_state_active() : m.workflows_state_inactive()
                          }
                          className={`size-1.5 shrink-0 rounded-full ${on ? "bg-emerald-500" : "bg-muted-foreground/40"}`}
                        />
                        <span
                          className={`truncate font-medium ${on ? "" : "text-muted-foreground"}`}
                        >
                          {w.name}
                        </span>
                        {w.tags.map((tag) => (
                          <Badge key={tag} variant="outline">
                            {tag}
                          </Badge>
                        ))}
                      </span>
                      {w.description && (
                        <span className="truncate text-muted-foreground">{w.description}</span>
                      )}
                    </span>
                    <span
                      className="w-20 shrink-0"
                      title={
                        row?.lastRunAt
                          ? m.workflows_run_summary({
                              runs: row.runs,
                              failed: row.failed,
                              age: formatAge(now - row.lastRunAt.getTime()),
                            })
                          : undefined
                      }
                    >
                      {ran && (
                        <LineSparkline
                          data={trend.map((runs) => ({ runs }))}
                          dataKey="runs"
                          width={80}
                          height={20}
                          color="var(--chart-positive)"
                          aria-label={m.workflows_trend_label({ values: trend.join(", ") })}
                        />
                      )}
                    </span>
                  </Link>
                  <div className="flex items-center gap-4 px-5">
                    <Switch
                      aria-label={
                        on
                          ? m.workflows_turn_off({ name: w.name })
                          : m.workflows_turn_on({ name: w.name })
                      }
                      checked={on}
                      onCheckedChange={(next) => void onToggle(w.id, next, w.published)}
                    />
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        aria-label={m.workflows_more_for({ name: w.name })}
                        title={m.workflows_more()}
                        className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
                      >
                        <HugeiconsIcon icon={MoreVerticalIcon} className="size-4" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          onClick={() =>
                            void router.navigate({
                              to: "/p/$projectSlug/workflows/$workflowId",
                              params: { projectSlug, workflowId: w.id },
                            })
                          }
                        >
                          <HugeiconsIcon icon={LinkSquare02Icon} />
                          {m.workflows_action_open()}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() =>
                            void router.navigate({
                              to: "/p/$projectSlug/runs",
                              params: { projectSlug },
                              search: { wf: w.id },
                            })
                          }
                        >
                          <HugeiconsIcon icon={Clock01Icon} />
                          {m.workflows_action_view_runs()}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => void onDuplicate(w.id, w.name)}>
                          <HugeiconsIcon icon={Copy01Icon} />
                          {m.workflows_action_duplicate()}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => void onExport(w.id, w.name)}>
                          <HugeiconsIcon icon={Download01Icon} />
                          {m.workflows_action_export()}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setSharing({ id: w.id, name: w.name })}>
                          <HugeiconsIcon icon={Share08Icon} />
                          {m.workflows_action_share()}
                        </DropdownMenuItem>
                        {targets.length > 0 && (
                          <DropdownMenuItem onClick={() => setMoving([{ id: w.id, name: w.name }])}>
                            <HugeiconsIcon icon={FolderTransferIcon} />
                            {m.workflows_move_to_project()}
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() => setToDelete({ id: w.id, name: w.name })}
                        >
                          <HugeiconsIcon icon={Delete02Icon} />
                          {m.common_delete()}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Always mounted, so the bar can transition in and out. inert keeps it out of reach when closed. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-[max(1.5rem,env(safe-area-inset-bottom))] z-40 flex justify-center px-4">
        <div
          role="toolbar"
          aria-label={m.workflows_move_workflows()}
          inert={!selecting}
          data-open={selecting}
          className="pointer-events-auto flex translate-y-3 scale-[0.98] items-center gap-1 rounded-xl border bg-background py-1.5 pr-1.5 pl-4 opacity-0 shadow-[0_1px_2px_rgb(0_0_0/0.04),0_8px_24px_-6px_rgb(0_0_0/0.12)] transition-[transform,opacity] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] data-[open=true]:translate-y-0 data-[open=true]:scale-100 data-[open=true]:opacity-100 data-[open=true]:duration-200 motion-reduce:translate-y-0 motion-reduce:scale-100"
        >
          <span role="status" className="pr-2 text-muted-foreground tabular-nums">
            {m.workflows_selected({ count: chosen.length })}
          </span>
          <span aria-hidden className="mr-1 h-4 w-px bg-border" />
          <Button type="button" variant="ghost" onClick={() => toggleAll(!allChosen)}>
            {/* Both labels share one grid cell, so the button keeps its width when the label changes. */}
            <span className="grid">
              <span className={`col-start-1 row-start-1 ${allChosen ? "invisible" : ""}`}>
                {m.workflows_select_all()}
              </span>
              <span className={`col-start-1 row-start-1 ${allChosen ? "" : "invisible"}`}>
                {m.workflows_select_none()}
              </span>
            </span>
          </Button>
          <Button
            type="button"
            disabled={chosen.length === 0}
            onClick={() => setMoving(chosen.map((w) => ({ id: w.id, name: w.name })))}
          >
            <HugeiconsIcon icon={FolderTransferIcon} />
            {m.workflows_move_to_project()}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={m.workflows_select_done()}
            title={m.workflows_select_done()}
            onClick={stopSelecting}
          >
            <HugeiconsIcon icon={Cancel01Icon} />
          </Button>
        </div>
      </div>
      {importing && (
        <ImportDialog
          projectSlug={projectSlug}
          onClose={() => setImporting(false)}
          onImported={(result) => void onImported(result)}
        />
      )}
      {moving && (
        <MoveDialog
          projectSlug={projectSlug}
          targets={targets}
          workflows={moving}
          onClose={() => setMoving(null)}
          onMoved={async () => {
            stopSelecting();
            await router.invalidate();
          }}
        />
      )}
      {sharing && (
        <ShareDialog
          projectSlug={projectSlug}
          workflowId={sharing.id}
          workflowName={sharing.name}
          onClose={() => setSharing(null)}
        />
      )}
      {toDelete && (
        <ConfirmDialog
          title={m.workflows_delete_title({ name: toDelete.name })}
          description={m.workflows_delete_text()}
          action={m.common_delete()}
          cancel={m.workflows_delete_keep()}
          destructive
          busy={deleting}
          onCancel={() => setToDelete(null)}
          onConfirm={() => void onDelete(toDelete.id)}
        />
      )}
    </main>
  );
}
