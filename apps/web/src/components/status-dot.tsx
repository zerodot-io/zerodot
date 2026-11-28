// SPDX-License-Identifier: AGPL-3.0-only
import { cn } from "@zerodot/ui";
import { m } from "../lib/i18n";

const COLORS: Record<string, string> = {
  queued: "bg-muted-foreground/50",
  running: "bg-amber-500 animate-pulse motion-reduce:animate-none",
  waiting: "bg-sky-500",
  succeeded: "bg-emerald-500",
  failed: "bg-red-500",
  cancelled: "bg-muted-foreground/50",
  skipped: "bg-muted-foreground/30",
  idle: "bg-muted-foreground/30",
};

export function StatusDot({ status, className }: { status: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2 rounded-full", COLORS[status] ?? COLORS.idle, className)}
    />
  );
}

/** The name of a run or step status. An unknown status shows as it is. */
export function statusName(status: string): string {
  switch (status) {
    case "queued":
      return m.status_queued();
    case "running":
      return m.status_running();
    case "waiting":
      return m.status_waiting();
    case "succeeded":
      return m.status_succeeded();
    case "failed":
      return m.status_failed();
    case "cancelled":
      return m.status_cancelled();
    case "skipped":
      return m.status_skipped();
    case "idle":
      return m.status_idle();
    default:
      return status;
  }
}

export function StatusLabel({ status }: { status: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <StatusDot status={status} />
      <span className="capitalize">{statusName(status)}</span>
    </span>
  );
}
