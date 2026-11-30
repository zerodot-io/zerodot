// SPDX-License-Identifier: AGPL-3.0-only

import { createFileRoute, useRouter } from "@tanstack/react-router";
import type { AiProviderSummary } from "@zerodot/server/ai-providers";
import { Button, Field, FieldLabel, Input } from "@zerodot/ui";
import { type FormEvent, useState } from "react";
import { AiProvidersSection } from "../components/ai-providers-section";
import { MembersSection } from "../components/members-section";
import { TimezoneSelect } from "../components/timezone-select";
import { m } from "../lib/i18n";
import { listMembersFn } from "../server/members-fns";
import {
  getSettingsFn,
  listProjectAiProvidersFn,
  removeProjectAiProviderFn,
  setProjectAiProviderFn,
  setSettingsFn,
} from "../server/settings-fns";

export const Route = createFileRoute("/p/$projectSlug/settings")({
  head: () => ({ meta: [{ title: m.title_page({ page: m.settings_title() }) }] }),
  loader: async ({ params, context }) => {
    const data = { projectSlug: params.projectSlug };
    const isAdmin = context.project.role.split(",").some((r) => r === "owner" || r === "admin");
    const [settings, members, aiProviders] = await Promise.all([
      getSettingsFn({ data }),
      listMembersFn({ data }),
      isAdmin ? listProjectAiProvidersFn({ data }) : Promise.resolve(null),
    ]);
    return { settings, members, aiProviders };
  },
  component: Settings,
});

function Settings() {
  const { settings, members, aiProviders: initialAiProviders } = Route.useLoaderData();
  const { projectSlug } = Route.useParams();
  const { project } = Route.useRouteContext();
  const router = useRouter();
  const canEdit = project.role.split(",").some((r) => r === "owner" || r === "admin");
  const [days, setDays] = useState(settings.runRetentionDays?.toString() ?? "");
  const [timezone, setTimezone] = useState(settings.timezone ?? "UTC");
  const [message, setMessage] = useState<string | null>(null);
  const [aiProviders, setAiProviders] = useState<AiProviderSummary[] | null>(initialAiProviders);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    const value = days.trim() === "" ? null : Number(days);
    if (value !== null && (!Number.isInteger(value) || value < 1 || value > 3650)) {
      setMessage(m.settings_retention_invalid());
      return;
    }
    try {
      await setSettingsFn({
        data: {
          projectSlug,
          runRetentionDays: value,
          timezone: timezone === "UTC" ? null : timezone,
        },
      });
      await router.invalidate();
      setMessage(m.common_saved());
    } catch (error) {
      setMessage(error instanceof Error ? error.message : m.settings_save_failed());
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-6 py-8">
      <h1 className="text-xl font-semibold tracking-tight">{m.settings_title()}</h1>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <Field>
          <FieldLabel htmlFor="run-retention">{m.settings_retention_label()}</FieldLabel>
          <Input
            id="run-retention"
            className="w-48"
            inputMode="numeric"
            placeholder={m.settings_retention_placeholder()}
            value={days}
            disabled={!canEdit}
            onChange={(event) => setDays(event.target.value)}
          />
        </Field>
        <p className="max-w-prose text-pretty text-sm text-muted-foreground">
          {m.settings_retention_help()}
        </p>
        <Field>
          <FieldLabel htmlFor="project-timezone">{m.settings_timezone_label()}</FieldLabel>
          <TimezoneSelect
            id="project-timezone"
            value={timezone}
            disabled={!canEdit}
            onChange={setTimezone}
          />
        </Field>
        <p className="max-w-prose text-pretty text-sm text-muted-foreground">
          {m.settings_timezone_help()}
        </p>
        <div className="flex items-center gap-3">
          {canEdit ? (
            <Button type="submit">{m.common_save()}</Button>
          ) : (
            <span className="text-muted-foreground">{m.settings_owner_only()}</span>
          )}
          {message && (
            <span role="status" className="text-muted-foreground">
              {message}
            </span>
          )}
        </div>
      </form>
      {canEdit && (
        <AiProvidersSection
          description={m.ai_providers_help_project()}
          providers={aiProviders}
          onSave={async (input) => {
            setAiProviders(
              await setProjectAiProviderFn({
                data: { projectSlug, ...input },
              }),
            );
            window.dispatchEvent(new Event("zerodot:ai-models-changed"));
          }}
          onRemove={async (provider) => {
            setAiProviders(
              await removeProjectAiProviderFn({
                data: { projectSlug, provider },
              }),
            );
            window.dispatchEvent(new Event("zerodot:ai-models-changed"));
          }}
        />
      )}
      <MembersSection projectSlug={projectSlug} data={members} />
    </main>
  );
}
