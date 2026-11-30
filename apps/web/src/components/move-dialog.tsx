// SPDX-License-Identifier: AGPL-3.0-only

import { useRouter } from "@tanstack/react-router";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldLabel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
  toast,
} from "@zerodot/ui";
import { useEffect, useState } from "react";
import { m } from "../lib/i18n";
import { moveWorkflowsFn, previewMoveFn } from "../server/fns";

type Preview = Awaited<ReturnType<typeof previewMoveFn>>;

export type MoveTarget = { slug: string; name: string };

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : m.common_error_generic();

const count = (n: number) => (n === 1 ? m.move_one_workflow() : m.move_n_workflows({ n }));

/**
 * Moves workflows to another project. The dialog lists the credentials and variables that the
 * other project does not have, before the move. Credentials and variables are never copied.
 */
export function MoveDialog({
  projectSlug,
  targets,
  workflows,
  onClose,
  onMoved,
}: {
  projectSlug: string;
  /** The projects of the user, without the current one. */
  targets: MoveTarget[];
  workflows: { id: string; name: string }[];
  onClose: () => void;
  /** Runs after the move. The caller refreshes its data. */
  onMoved: (ids: string[]) => void | Promise<void>;
}) {
  const router = useRouter();
  const [targetSlug, setTargetSlug] = useState<string | null>(
    targets.length === 1 ? (targets[0]?.slug ?? null) : null,
  );
  const [warnings, setWarnings] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = workflows.map((w) => w.id);
  const idsKey = ids.join(",");

  useEffect(() => {
    if (!targetSlug) return;
    let current = true;
    setWarnings(null);
    setError(null);
    previewMoveFn({ data: { projectSlug, targetSlug, workflowIds: idsKey.split(",") } }).then(
      (result) => current && setWarnings(result),
      (caught) => current && setError(errorText(caught)),
    );
    return () => {
      current = false;
    };
  }, [projectSlug, targetSlug, idsKey]);

  const target = targets.find((t) => t.slug === targetSlug);
  const missing = (warnings?.workflows ?? []).filter(
    (w) =>
      w.missingCredentials.length > 0 ||
      w.missingVariables.length > 0 ||
      w.missingTables.length > 0 ||
      w.externalCalls.length > 0 ||
      w.lostErrorWorkflow !== null,
  );
  const losing = warnings?.losingErrorWorkflow ?? [];
  const activeCount = (warnings?.workflows ?? []).filter((w) => w.active).length;

  async function onMove() {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const result = await moveWorkflowsFn({
        data: { projectSlug, targetSlug: target.slug, workflowIds: ids },
      });
      await onMoved(result.moved);
      onClose();
      toast.success(`Moved ${count(result.moved.length)} to ${result.target.name}`, {
        description:
          result.wasActive > 0
            ? `${result.wasActive} ${result.wasActive === 1 ? "was" : "were"} turned off. Check credentials, then turn ${result.wasActive === 1 ? "it" : "them"} on.`
            : undefined,
        action: {
          label: "{m.move_open_project()}",
          onClick: () =>
            void router.navigate({
              to: "/p/$projectSlug/workflows",
              params: { projectSlug: result.target.slug },
              search: { all: true },
            }),
        },
      });
    } catch (caught) {
      setError(errorText(caught));
      setBusy(false);
    }
  }

  const only = workflows.length === 1 ? workflows[0] : undefined;

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {only ? `Move ${only.name}` : `Move ${count(workflows.length)}`}
          </DialogTitle>
          <DialogDescription>
            Triggers, webhook URLs, versions, runs, and stats move with the workflow. Credentials,
            variables, and tables stay in this project.
          </DialogDescription>
        </DialogHeader>

        <Field>
          <FieldLabel htmlFor="move-target">{m.move_move_to()}</FieldLabel>
          <Select
            value={targetSlug}
            items={targets.map((t) => ({ value: t.slug, label: t.name }))}
            onValueChange={(value) => setTargetSlug(value)}
          >
            <SelectTrigger id="move-target">
              <SelectValue placeholder={m.move_select_project()} />
            </SelectTrigger>
            <SelectContent>
              {targets.map((t) => (
                <SelectItem key={t.slug} value={t.slug}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        {target && warnings === null && !error && (
          <span className="flex items-center gap-2">
            <Spinner /> Checking {target.name}
          </span>
        )}
        {activeCount > 0 && (
          <p>
            {count(activeCount)} {activeCount === 1 ? "is" : "are"} active. The move turns{" "}
            {activeCount === 1 ? "it" : "them"} off. Turn {activeCount === 1 ? "it" : "them"} on in
            the new project.
          </p>
        )}
        {missing.length > 0 && target && (
          <div role="alert" className="flex flex-col gap-2 rounded-lg border p-3">
            <span className="font-medium text-foreground">{m.move_check_before()}</span>
            <p>
              The move does not copy credentials, variables, or tables. Make them in {target.name}.
              A missing credential is cleared from the draft. Choose it again in the editor.
            </p>
            <ul className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">
              {missing.map((w) => (
                <li key={w.workflowId} className="flex flex-col">
                  <span className="truncate font-medium text-foreground">{w.name}</span>
                  {w.missingCredentials.length > 0 && (
                    <span>Credential on: {w.missingCredentials.join(", ")}</span>
                  )}
                  {w.missingVariables.length > 0 && (
                    <span>Variables: {w.missingVariables.join(", ")}</span>
                  )}
                  {w.missingTables.length > 0 && (
                    <span>Table missing on: {w.missingTables.join(", ")}</span>
                  )}
                  {w.externalCalls.length > 0 && (
                    <span>Calls a workflow that stays: {w.externalCalls.join(", ")}</span>
                  )}
                  {w.lostErrorWorkflow && (
                    <span>Error workflow {w.lostErrorWorkflow} stays. It is removed.</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {losing.length > 0 && (
          <p>
            These workflows use a moved workflow as error workflow. They lose it:{" "}
            {losing.join(", ")}.
          </p>
        )}
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !target || warnings === null} onClick={() => void onMove()}>
            {busy && <Spinner />}
            Move
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
