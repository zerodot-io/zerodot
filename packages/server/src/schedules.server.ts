// SPDX-License-Identifier: AGPL-3.0-only
import {
  forOrganization,
  listCronWorkflowIds,
  listProjectCronSchedules,
  listProjectPollSchedules,
  listWorkflowCronSchedules,
  listWorkflowPollSchedules,
} from "@zerodot/db";
import {
  syncPollers,
  syncSchedulers,
  workflowPollerPrefix,
  workflowSchedulerPrefix,
} from "@zerodot/queue";
import { getServices } from "./services.server";

/**
 * Make the schedulers of one workflow match its state. An active, published workflow gets one
 * scheduler for each cron trigger and one poller for each poll trigger. Any other workflow gets
 * none. A poll trigger that stops loses what it remembered, so it starts with a first poll.
 */
export async function syncWorkflowSchedules(organizationId: string, workflowId: string) {
  const { db, systemQueue } = await getServices();
  const schedules = await listWorkflowCronSchedules(db, organizationId, workflowId);
  await syncSchedulers(systemQueue, schedules, workflowSchedulerPrefix(workflowId));
  const pollers = await listWorkflowPollSchedules(db, organizationId, workflowId);
  await syncPollers(systemQueue, pollers, workflowPollerPrefix(workflowId));
  await forOrganization(db, organizationId).workflows.resetPollState(
    workflowId,
    pollers.map((p) => p.triggerId),
  );
}

/** Sync every workflow of a project. A project time zone change needs it. */
export async function syncProjectSchedules(organizationId: string) {
  const { db, systemQueue } = await getServices();
  const [workflowIds, cronSchedules, pollSchedules] = await Promise.all([
    listCronWorkflowIds(db, organizationId),
    listProjectCronSchedules(db, organizationId),
    listProjectPollSchedules(db, organizationId),
  ]);
  if (workflowIds.length === 0) return;

  const cronsByWorkflow = new Map<string, typeof cronSchedules>();
  for (const s of cronSchedules) {
    const list = cronsByWorkflow.get(s.workflowId) ?? [];
    list.push(s);
    cronsByWorkflow.set(s.workflowId, list);
  }
  const pollsByWorkflow = new Map<string, typeof pollSchedules>();
  for (const p of pollSchedules) {
    const list = pollsByWorkflow.get(p.workflowId) ?? [];
    list.push(p);
    pollsByWorkflow.set(p.workflowId, list);
  }

  await Promise.all(
    workflowIds.map(async (workflowId) => {
      await syncSchedulers(
        systemQueue,
        cronsByWorkflow.get(workflowId) ?? [],
        workflowSchedulerPrefix(workflowId),
      );
      await syncPollers(
        systemQueue,
        pollsByWorkflow.get(workflowId) ?? [],
        workflowPollerPrefix(workflowId),
      );
    }),
  );
  const keepTriggerIds = workflowIds.flatMap((id) =>
    (pollsByWorkflow.get(id) ?? []).map((p) => p.triggerId),
  );
  await forOrganization(db, organizationId).workflows.resetPollStates(workflowIds, keepTriggerIds);
}
