// SPDX-License-Identifier: AGPL-3.0-only

import {
  Activity01Icon,
  CheckListIcon,
  Layers01Icon,
  LockPasswordIcon,
  PackageIcon,
  ServerStack01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { Link, useLocation } from "@tanstack/react-router";
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from "@zerodot/ui";
import { m, msg } from "../lib/i18n";
import { ThemeMenu } from "./theme-switch";
import { AdminUpdateNotice } from "./update-notice";

/** Tabs of the /system page, kept in the `tab` search param. Nodes is its own route. */
export const SYSTEM_TABS = ["overview", "queues", "jobs", "instance", "auth"] as const;
export type SystemTab = (typeof SYSTEM_TABS)[number];
const TABS: Record<SystemTab, { labelKey: string; icon: IconSvgElement }> = {
  overview: { labelKey: "sys_overview", icon: Activity01Icon },
  queues: { labelKey: "sys_queues", icon: Layers01Icon },
  jobs: { labelKey: "sys_jobs", icon: CheckListIcon },
  instance: { labelKey: "sys_instance", icon: ServerStack01Icon },
  auth: { labelKey: "sys_auth", icon: LockPasswordIcon },
};

/** The frame of each System page. All of them have the same width and header. */
export function SystemPage({
  homeSlug,
  status,
  children,
}: {
  homeSlug: string | null | undefined;
  /** Shows next to the title, for example the live status. */
  status?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    // The page scrolls in this box, not in the window. So its scrollbar has a fixed place under a
    // dialog, and the content does not move between tabs or when a dialog locks the window.
    <div className="h-svh overflow-y-auto [scrollbar-gutter:stable_both-edges]">
      <main className="reveal mx-auto flex w-full max-w-5xl flex-col gap-8 p-6">
        <SystemHeader homeSlug={homeSlug}>{status}</SystemHeader>
        {children}
      </main>
    </div>
  );
}

/** Header of the System pages: the title, the tabs, the theme, and a link back to the app. */
function SystemHeader({
  homeSlug,
  children,
}: {
  homeSlug: string | null | undefined;
  /** Shows next to the title, for example the live status. */
  children?: React.ReactNode;
}) {
  const { pathname, search } = useLocation();
  const tab = SYSTEM_TABS.find((t) => t === (search as { tab?: unknown }).tab) ?? "overview";
  const current = pathname === "/system/nodes" ? "nodes" : tab;
  return (
    <header className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold">{m.sys_title()}</h1>
          {children}
        </div>
        <div className="flex items-center gap-3">
          <ThemeMenu />
          {homeSlug && (
            <Link
              to="/p/$projectSlug/workflows"
              params={{ projectSlug: homeSlug }}
              search={{ all: true }}
              className="text-muted-foreground transition-colors duration-150 ease-out hover:text-foreground"
            >
              {m.sys_back_to_app()}
            </Link>
          )}
        </div>
      </div>
      {/* The tabs are links, so each tab has its own URL and the back button works.
          On a phone only the current tab shows its label. */}
      <Tabs value={current}>
        <TabsList
          variant="line"
          size="default"
          aria-label={m.sys_title()}
          className="scrollbar-hide w-full justify-start overflow-x-auto"
        >
          <TabsIndicator />
          {SYSTEM_TABS.map((t) => {
            const { labelKey, icon: Icon } = TABS[t];
            return (
              <TabsTrigger
                key={t}
                value={t}
                nativeButton={false}
                className="flex-none"
                render={<Link to="/system" search={t === "overview" ? {} : { tab: t }} />}
              >
                <HugeiconsIcon icon={Icon} aria-hidden="true" />
                <span className={t === current ? undefined : "max-md:sr-only"}>
                  {msg(labelKey)}
                </span>
              </TabsTrigger>
            );
          })}
          <TabsTrigger
            value="nodes"
            nativeButton={false}
            className="flex-none"
            render={<Link to="/system/nodes" />}
          >
            <HugeiconsIcon icon={PackageIcon} aria-hidden="true" />
            <span className={current === "nodes" ? undefined : "max-md:sr-only"}>
              {m.nav_nodes()}
            </span>
          </TabsTrigger>
        </TabsList>
      </Tabs>
      {/* System pages are for the instance admin only, so the dot shows here too. */}
      <AdminUpdateNotice />
    </header>
  );
}
