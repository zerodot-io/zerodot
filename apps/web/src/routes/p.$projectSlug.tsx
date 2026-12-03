// SPDX-License-Identifier: AGPL-3.0-only

import {
  BubbleChatIcon,
  ChartColumnIcon,
  Folder02Icon,
  FunctionOfXIcon,
  HistoryIcon,
  Key01Icon,
  Logout01Icon,
  MagicWand01Icon,
  Menu01Icon,
  PackageIcon,
  PlusSignIcon,
  ServerStack01Icon,
  Settings02Icon,
  SidebarLeft01Icon,
  SidebarLeftIcon,
  TableIcon,
  UserCircleIcon,
  VaultIcon,
  WorkflowSquare06Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  createFileRoute,
  getRouteApi,
  Link,
  Outlet,
  redirect,
  useNavigate,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { authClient } from "@zerodot/auth/client";
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  LogoMark,
  Tooltip,
} from "@zerodot/ui";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { AboutDialog } from "../components/about-dialog";
import { BuildWithAiPanel } from "../components/build-with-ai-panel";
import { CommandPalette, type PaletteAction } from "../components/command-palette";
import { FeedbackWidget, openFeedback, setFeedbackUser } from "../components/feedback-widget";
import { LanguageMenu, LanguageSelect } from "../components/language-select";
import { NewProjectInput, ProjectDialog } from "../components/project-dialog";
import {
  type BuildWithAiTab,
  type OpenBuildWithAiOptions,
  ProjectSidebarContext,
} from "../components/project-sidebar-context";
import { ThemeSelect, ThemeSubmenu } from "../components/theme-switch";
import { type Release, UpdateNotice } from "../components/update-notice";
import { m } from "../lib/i18n";
import { AI_OPEN_COOKIE, SIDEBAR_HIDDEN_COOKIE, writeCookie } from "../lib/ui-cookies";
import { getIsInstanceAdmin, getProjectFn, getUpdateFn } from "../server/fns";

/** The root route has the feedback widget settings. */
const rootRoute = getRouteApi("__root__");

export const Route = createFileRoute("/p/$projectSlug")({
  beforeLoad: async ({ params }) => {
    const ctx = await getProjectFn({ data: { projectSlug: params.projectSlug } });
    if (!ctx) throw redirect({ to: "/sign-in" });
    return ctx;
  },
  component: ProjectLayout,
});

type NavTo =
  | "/p/$projectSlug/workflows"
  | "/p/$projectSlug/runs"
  | "/p/$projectSlug/insights"
  | "/p/$projectSlug/credentials"
  | "/p/$projectSlug/variables"
  | "/p/$projectSlug/tables"
  | "/p/$projectSlug/api-keys"
  | "/p/$projectSlug/settings";

/** A function, not a constant: the labels depend on the locale of the request. */
function getNavItems(): { to: NavTo; label: string; icon: IconSvgElement }[] {
  return [
    { to: "/p/$projectSlug/workflows", label: m.nav_workflows(), icon: WorkflowSquare06Icon },
    { to: "/p/$projectSlug/runs", label: m.nav_runs(), icon: HistoryIcon },
    { to: "/p/$projectSlug/insights", label: m.nav_insights(), icon: ChartColumnIcon },
    { to: "/p/$projectSlug/credentials", label: m.nav_credentials(), icon: VaultIcon },
    { to: "/p/$projectSlug/variables", label: m.nav_variables(), icon: FunctionOfXIcon },
    { to: "/p/$projectSlug/tables", label: m.nav_tables(), icon: TableIcon },
    { to: "/p/$projectSlug/api-keys", label: m.nav_api_keys(), icon: Key01Icon },
    { to: "/p/$projectSlug/settings", label: m.nav_settings(), icon: Settings02Icon },
  ];
}

const railItem =
  "flex size-9 items-center justify-center rounded-lg transition-colors duration-150 ease-out";
const railActive = { className: "bg-muted text-foreground" };
const railInactive = { className: "text-muted-foreground hover:bg-muted hover:text-foreground" };
const railButton = `${railItem} ${railInactive.className}`;

const sheetItem =
  "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-150 ease-out";
const sheetActive = { className: "bg-muted text-foreground" };
const sheetInactive = { className: "text-muted-foreground hover:bg-muted hover:text-foreground" };
const sheetButton = `${sheetItem} ${sheetInactive.className}`;

const HIDDEN_KEY = "zerodot:sidebar-hidden";
const AI_SIDEBAR_OPEN_KEY = "zerodot:ai-sidebar-open";

/** The cookie lets the server render the saved panel state with no layout shift. */
function saveAiOpen(open: boolean) {
  writeCookie(AI_OPEN_COOKIE, open ? "1" : "0");
  try {
    localStorage.setItem(AI_SIDEBAR_OPEN_KEY, open ? "1" : "0");
  } catch {
    // storage blocked
  }
}

function ProjectLayout() {
  const {
    user,
    project,
    projects,
    aiWidth: savedAiWidth,
    sidebarHidden: savedHidden,
  } = Route.useRouteContext();
  const navigate = useNavigate();
  const router = useRouter();
  const [newProject, setNewProject] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [about, setAbout] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [hidden, setHiddenState] = useState(savedHidden ?? false);
  const [animate, setAnimate] = useState(false);
  const [instanceAdmin, setInstanceAdmin] = useState(false);
  const [releases, setReleases] = useState<Release[]>([]);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiAnimate, setAiAnimate] = useState(false);
  const [mobileAiOpen, setMobileAiOpen] = useState(false);
  const [aiTab, setAiTab] = useState<BuildWithAiTab>("chat");
  const [aiFocusTick, setAiFocusTick] = useState(0);
  const [activeWorkflowId, setActiveWorkflowId] = useState<string | undefined>(undefined);
  const [aiWorkflowOverride, setAiWorkflowOverride] = useState<string | undefined>(undefined);
  // The workflow list never shows the AI panel. "Build with AI" there makes a workflow first.
  const aiHidden = useRouterState({
    select: (state) =>
      state.matches.some((match) => match.routeId === "/p/$projectSlug/workflows/"),
  });
  const slug = project.slug;
  const canCreateKey = project.role.split(",").some((r) => r === "owner" || r === "admin");
  const navItems = getNavItems();
  const { widgetId, system } = rootRoute.useLoaderData();
  const feedbackProperties = useMemo(() => ({ version: __APP_VERSION__, system }), [system]);
  const openBuildWithAi = useCallback((options?: OpenBuildWithAiOptions) => {
    if (options?.tab) setAiTab(options.tab);
    setAiWorkflowOverride(options?.workflowId);
    setAiOpen(true);
    setMobileAiOpen(true);
    setAiFocusTick((n) => n + 1);
    saveAiOpen(true);
  }, []);
  const closeBuildWithAi = useCallback(() => {
    setAiOpen(false);
    setMobileAiOpen(false);
    setAiWorkflowOverride(undefined);
    saveAiOpen(false);
  }, []);
  const sidebarState = useMemo(
    () => ({
      sidebarHidden: hidden,
      openAbout: () => setAbout(true),
      aiOpen,
      openBuildWithAi,
      closeBuildWithAi,
      activeWorkflowId,
      setActiveWorkflowId,
    }),
    [hidden, aiOpen, openBuildWithAi, closeBuildWithAi, activeWorkflowId],
  );

  // Once per layout mount. The layout stays mounted while you move between pages.
  useEffect(() => {
    getIsInstanceAdmin()
      .then(setInstanceAdmin)
      .catch(() => setInstanceAdmin(false));
  }, []);

  // The instance admin sees the update dot while a newer version exists. The server caches the answer.
  useEffect(() => {
    if (!instanceAdmin) return;
    getUpdateFn({ data: { current: __APP_VERSION__ } })
      .then(({ releases }) => setReleases(releases))
      .catch(() => undefined);
  }, [instanceAdmin]);

  // The feedback widget gets the name and email of who sends feedback, and the role.
  useEffect(() => {
    setFeedbackUser(
      { id: user.id, name: user.name, email: user.email },
      instanceAdmin ? "instance admin" : "member",
    );
    return () => setFeedbackUser(null);
  }, [user.id, user.name, user.email, instanceAdmin]);

  // Migration: no cookie yet. Use the old saved state once, then write the cookie.
  // The AI panel never opens by itself: it starts closed on every load.
  useEffect(() => {
    try {
      if (savedHidden === null) {
        const value = localStorage.getItem(HIDDEN_KEY) === "1";
        setHiddenState(value);
        writeCookie(SIDEBAR_HIDDEN_COOKIE, value ? "1" : "0");
      }
    } catch {
      // storage blocked: keep default
    }
  }, [savedHidden]);

  useEffect(() => {
    // Turn animation on after the first paint of the saved state.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setAiAnimate(true));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, []);

  function setHidden(value: boolean) {
    setAnimate(true);
    setHiddenState(value);
    writeCookie(SIDEBAR_HIDDEN_COOKIE, value ? "1" : "0");
    try {
      localStorage.setItem(HIDDEN_KEY, value ? "1" : "0");
    } catch {
      // storage blocked: state lasts for this page load only
    }
  }

  const paletteActions: PaletteAction[] = [
    ...navItems.map(({ to, label, icon: Icon }) => ({
      id: `page:${to}`,
      group: m.palette_group_pages(),
      label,
      icon: <HugeiconsIcon icon={Icon} className="size-4" />,
      run: () =>
        navigate({
          to,
          params: { projectSlug: slug },
          ...(to === "/p/$projectSlug/workflows" ? { search: { all: true } } : {}),
        }),
    })),
    ...projects.map((p) => ({
      id: `project:${p.slug}`,
      group: m.nav_projects(),
      label: p.name,
      icon: <HugeiconsIcon icon={Folder02Icon} className="size-4" />,
      run: () =>
        navigate({
          to: "/p/$projectSlug/workflows",
          params: { projectSlug: p.slug },
          search: { all: true },
        }),
    })),
    ...(aiHidden
      ? []
      : [
          {
            id: "build-with-ai",
            group: m.palette_group_actions(),
            label: m.buildai_button(),
            icon: <HugeiconsIcon icon={MagicWand01Icon} className="size-4" />,
            run: () => openBuildWithAi(),
          },
        ]),
    {
      id: "new-project",
      group: m.palette_group_actions(),
      label: m.nav_new_project(),
      icon: <HugeiconsIcon icon={PlusSignIcon} className="size-4" />,
      run: () => setNewProject(true),
    },
    ...(instanceAdmin
      ? []
      : [
          {
            id: "account",
            group: m.palette_group_actions(),
            label: m.nav_account(),
            icon: <HugeiconsIcon icon={UserCircleIcon} className="size-4" />,
            run: () => navigate({ to: "/account" }),
          },
        ]),
    ...(instanceAdmin
      ? [
          {
            id: "system",
            group: m.palette_group_actions(),
            label: m.nav_system(),
            icon: <HugeiconsIcon icon={Settings02Icon} className="size-4" />,
            run: () => navigate({ to: "/system" }),
          },
        ]
      : []),
    {
      id: "sign-out",
      group: m.palette_group_actions(),
      label: m.nav_sign_out(),
      icon: <HugeiconsIcon icon={Logout01Icon} className="size-4" />,
      run: async () => {
        await authClient.signOut();
        await navigate({ to: "/sign-in" });
      },
    },
  ];

  async function signOut() {
    if (!confirmSignOut) {
      setConfirmSignOut(true);
      return;
    }
    await authClient.signOut();
    await navigate({ to: "/sign-in" });
  }

  // The rail floats over every page. Showing or hiding it does not move the page.
  // On a phone, a menu button opens the same links in a bottom sheet.
  // On desktop, the AI chat + MCP panel is docked permanently as a right sidebar.
  return (
    <div className="flex min-h-svh overflow-x-clip max-md:pb-20 max-md:has-data-editor:pb-0">
      <button
        type="button"
        aria-label={m.nav_open_menu()}
        onClick={() => setNavOpen(true)}
        className="fixed bottom-4 left-4 z-20 flex size-11 items-center justify-center rounded-full border bg-card text-muted-foreground shadow-md hover:text-foreground md:hidden"
      >
        <HugeiconsIcon icon={Menu01Icon} className="size-5" />
      </button>
      <Drawer
        open={navOpen}
        onOpenChange={(open) => {
          setNavOpen(open);
          if (!open) setConfirmSignOut(false);
        }}
      >
        <DrawerContent>
          <div className="border-b p-4 pr-12">
            <DrawerTitle>{project.name}</DrawerTitle>
            <p className="text-muted-foreground">{user.email}</p>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-2">
            <nav aria-label={m.nav_project()} className="flex flex-col">
              {navItems.map(({ to, label, icon: Icon }) => (
                <Fragment key={to}>
                  {to === "/p/$projectSlug/settings" && instanceAdmin && (
                    <Link
                      to="/system/nodes"
                      onClick={() => setNavOpen(false)}
                      className={sheetItem}
                      activeProps={sheetActive}
                      inactiveProps={sheetInactive}
                    >
                      <HugeiconsIcon icon={PackageIcon} className="size-4" />
                      {m.nav_nodes()}
                    </Link>
                  )}
                  {to === "/p/$projectSlug/workflows" ? (
                    <Link
                      to={to}
                      params={{ projectSlug: slug }}
                      search={{ all: true }}
                      onClick={() => setNavOpen(false)}
                      className={sheetItem}
                      activeProps={sheetActive}
                      inactiveProps={sheetInactive}
                    >
                      <HugeiconsIcon icon={Icon} className="size-4" />
                      {label}
                    </Link>
                  ) : (
                    <Link
                      to={to}
                      params={{ projectSlug: slug }}
                      onClick={() => setNavOpen(false)}
                      className={sheetItem}
                      activeProps={sheetActive}
                      inactiveProps={sheetInactive}
                    >
                      <HugeiconsIcon icon={Icon} className="size-4" />
                      {label}
                    </Link>
                  )}
                </Fragment>
              ))}
              {!aiHidden && (
                <button
                  type="button"
                  onClick={() => {
                    setNavOpen(false);
                    openBuildWithAi();
                  }}
                  className={sheetButton}
                >
                  <HugeiconsIcon icon={MagicWand01Icon} className="size-4 text-primary" />
                  {m.buildai_button()}
                </button>
              )}
            </nav>
            <div className="flex flex-col border-t pt-2">
              <p className="px-3 py-2 text-muted-foreground">{m.nav_projects()}</p>
              {projects.map((p) => (
                <Link
                  key={p.slug}
                  to="/p/$projectSlug/workflows"
                  params={{ projectSlug: p.slug }}
                  search={{ all: true }}
                  onClick={() => setNavOpen(false)}
                  className={`${sheetButton} ${p.slug === slug ? "font-medium text-foreground" : ""}`}
                >
                  <HugeiconsIcon icon={Folder02Icon} className="size-4" />
                  {p.name}
                </Link>
              ))}
              <button
                type="button"
                onClick={() => {
                  setNavOpen(false);
                  setNewProject(true);
                }}
                className={sheetButton}
              >
                <HugeiconsIcon icon={PlusSignIcon} className="size-4" />
                {m.nav_new_project()}
              </button>
            </div>
            <div className="flex flex-col border-t pt-2">
              {widgetId && (
                <button
                  type="button"
                  onClick={() => {
                    setNavOpen(false);
                    openFeedback();
                  }}
                  className={sheetButton}
                >
                  <HugeiconsIcon icon={BubbleChatIcon} className="size-4" />
                  {m.nav_send_feedback()}
                </button>
              )}
              {!instanceAdmin && (
                <Link to="/account" onClick={() => setNavOpen(false)} className={sheetButton}>
                  <HugeiconsIcon icon={UserCircleIcon} className="size-4" />
                  {m.nav_account()}
                </Link>
              )}
              {instanceAdmin && (
                <Link to="/system" onClick={() => setNavOpen(false)} className={sheetButton}>
                  <HugeiconsIcon icon={ServerStack01Icon} className="size-4" />
                  {m.nav_system()}
                </Link>
              )}
              <button
                type="button"
                onClick={() => {
                  setNavOpen(false);
                  setAbout(true);
                }}
                className={sheetButton}
              >
                <LogoMark className="w-4" />
                {m.nav_about()}
              </button>
              <div className="px-3 py-1.5">
                <LanguageSelect className="w-full" />
              </div>
              <div className="px-3 py-1.5">
                <ThemeSelect className="w-full" />
              </div>
              {/* The first tap asks to confirm. The second tap signs out. */}
              <button
                type="button"
                onClick={signOut}
                className={`${sheetButton} ${confirmSignOut ? "text-destructive hover:text-destructive" : ""}`}
              >
                <HugeiconsIcon icon={Logout01Icon} className="size-4" />
                {confirmSignOut ? m.nav_sign_out_tap() : m.nav_sign_out()}
              </button>
            </div>
          </div>
        </DrawerContent>
      </Drawer>
      {/* The small form of the rail. The logo stays on screen while the rail is hidden. */}
      <div
        inert={!hidden}
        className={`fixed top-1/2 left-3 z-20 flex -translate-y-1/2 flex-col items-center gap-1 rounded-xl border bg-card p-1.5 shadow-md max-md:hidden motion-reduce:transition-none ${animate ? "transition-opacity duration-150 ease-out" : ""} ${hidden ? "opacity-100" : "pointer-events-none opacity-0"}`}
      >
        <Tooltip label={m.nav_about()} side="right">
          <button
            type="button"
            aria-label={m.nav_about()}
            onClick={() => setAbout(true)}
            className="flex size-9 cursor-pointer items-center justify-center border-b pb-0.5 text-xs"
          >
            <LogoMark />
          </button>
        </Tooltip>
        <Tooltip label={m.nav_show_sidebar()} side="right">
          <button type="button" onClick={() => setHidden(false)} className={railButton}>
            <HugeiconsIcon icon={SidebarLeftIcon} className="size-4" />
          </button>
        </Tooltip>
      </div>
      <div
        inert={hidden}
        className={`fixed top-1/2 left-3 z-20 flex max-h-[calc(100dvh-15rem)] -translate-y-1/2 items-stretch max-md:hidden rounded-xl border bg-card shadow-md motion-reduce:transition-none ${animate ? "transition-[translate,opacity] duration-150 ease-out" : ""} ${hidden ? "pointer-events-none -translate-x-2 opacity-0" : ""}`}
      >
        <nav
          aria-label={m.nav_project()}
          className="flex min-h-0 flex-col items-center gap-1 overflow-y-auto p-1.5"
        >
          <Tooltip label={m.nav_about()} side="right">
            <button
              type="button"
              aria-label={m.nav_about()}
              onClick={() => setAbout(true)}
              className="flex size-9 cursor-pointer items-center justify-center border-b pb-0.5 text-xs"
            >
              <LogoMark />
            </button>
          </Tooltip>
          {navItems.map(({ to, label, icon: Icon }) => (
            <Fragment key={to}>
              {/* Nodes are for the whole instance. The link shows before the project settings. */}
              {to === "/p/$projectSlug/settings" && instanceAdmin && (
                <Tooltip label={m.nav_nodes()} side="right">
                  <Link
                    to="/system/nodes"
                    className={railItem}
                    activeProps={railActive}
                    inactiveProps={railInactive}
                  >
                    <HugeiconsIcon icon={PackageIcon} className="size-4" />
                  </Link>
                </Tooltip>
              )}
              <Tooltip label={label} side="right">
                {to === "/p/$projectSlug/workflows" ? (
                  <Link
                    to={to}
                    params={{ projectSlug: slug }}
                    search={{ all: true }}
                    className={railItem}
                    activeProps={railActive}
                    inactiveProps={railInactive}
                  >
                    <HugeiconsIcon icon={Icon} className="size-4" />
                  </Link>
                ) : (
                  <Link
                    to={to}
                    params={{ projectSlug: slug }}
                    className={railItem}
                    activeProps={railActive}
                    inactiveProps={railInactive}
                  >
                    <HugeiconsIcon icon={Icon} className="size-4" />
                  </Link>
                )}
              </Tooltip>
            </Fragment>
          ))}
          <span aria-hidden="true" className="my-0.5 h-px w-6 bg-border" />
          <DropdownMenu
            open={menuOpen}
            onOpenChange={(open) => {
              setMenuOpen(open);
              if (!open) {
                setCreating(false);
                setConfirmSignOut(false);
              }
            }}
          >
            <DropdownMenuTrigger aria-label={m.nav_account()} className={railButton}>
              <HugeiconsIcon icon={UserCircleIcon} className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="right" align="end">
              <DropdownMenuGroup>
                <DropdownMenuLabel>{user.email}</DropdownMenuLabel>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel className="flex items-center gap-1.5">
                  <HugeiconsIcon icon={Folder02Icon} className="size-4" />
                  {m.nav_projects()}
                </DropdownMenuLabel>
                {/* Tree: the line under the folder icon joins the projects to the label. */}
                <div className="ml-4 border-l pl-1">
                  {projects.map((p) => (
                    <DropdownMenuItem
                      key={p.slug}
                      className={p.slug === slug ? "font-medium" : undefined}
                      onClick={() =>
                        navigate({
                          to: "/p/$projectSlug/workflows",
                          params: { projectSlug: p.slug },
                          search: { all: true },
                        })
                      }
                    >
                      {p.name}
                    </DropdownMenuItem>
                  ))}
                  {creating ? (
                    <NewProjectInput
                      onCancel={() => setCreating(false)}
                      onCreated={async (newSlug) => {
                        setMenuOpen(false);
                        setCreating(false);
                        await navigate({
                          to: "/p/$projectSlug/workflows",
                          params: { projectSlug: newSlug },
                          search: { all: true },
                        });
                      }}
                    />
                  ) : (
                    <DropdownMenuItem closeOnClick={false} onClick={() => setCreating(true)}>
                      <HugeiconsIcon icon={PlusSignIcon} className="size-4" />
                      {m.nav_new_project()}
                    </DropdownMenuItem>
                  )}
                </div>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              {widgetId && (
                <DropdownMenuItem onClick={() => openFeedback()}>
                  <HugeiconsIcon icon={BubbleChatIcon} className="size-4" />
                  {m.nav_send_feedback()}
                </DropdownMenuItem>
              )}
              {!instanceAdmin && (
                <DropdownMenuItem onClick={() => navigate({ to: "/account" })}>
                  <HugeiconsIcon icon={UserCircleIcon} className="size-4" />
                  {m.nav_account()}
                </DropdownMenuItem>
              )}
              {instanceAdmin && (
                <DropdownMenuItem onClick={() => navigate({ to: "/system" })}>
                  <HugeiconsIcon icon={ServerStack01Icon} className="size-4" />
                  {m.nav_system()}
                </DropdownMenuItem>
              )}
              <LanguageMenu />
              <ThemeSubmenu />
              {/* The first click asks to confirm. The second click signs out. */}
              <DropdownMenuItem
                closeOnClick={false}
                variant={confirmSignOut ? "destructive" : "default"}
                onClick={signOut}
              >
                <HugeiconsIcon icon={Logout01Icon} className="size-4" />
                {confirmSignOut ? m.nav_sign_out_click() : m.nav_sign_out()}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Tooltip label={m.nav_hide_sidebar()} side="right">
            <button type="button" onClick={() => setHidden(true)} className={railButton}>
              <HugeiconsIcon icon={SidebarLeft01Icon} className="size-4" />
            </button>
          </Tooltip>
        </nav>
      </div>
      <CommandPalette slug={slug} actions={paletteActions} />
      <UpdateNotice releases={releases} />
      <FeedbackWidget widgetId={widgetId} properties={feedbackProperties} />
      {about && (
        <AboutDialog
          project={project.name}
          update={releases[0]?.version}
          onClose={() => setAbout(false)}
        />
      )}
      {newProject && (
        <ProjectDialog
          onClose={() => setNewProject(false)}
          onCreated={async (newSlug) => {
            setNewProject(false);
            await navigate({
              to: "/p/$projectSlug/workflows",
              params: { projectSlug: newSlug },
              search: { all: true },
            });
          }}
        />
      )}
      <div className="min-w-0 flex-1">
        <ProjectSidebarContext.Provider value={sidebarState}>
          <Outlet />
        </ProjectSidebarContext.Provider>
      </div>
      <BuildWithAiPanel
        desktopOpen={aiOpen && !aiHidden}
        animate={aiAnimate}
        mobileOpen={mobileAiOpen && !aiHidden}
        tab={aiTab}
        focusTick={aiFocusTick}
        onTabChange={setAiTab}
        projectSlug={slug}
        canCreateKey={canCreateKey}
        instanceAdmin={instanceAdmin}
        workflowId={aiWorkflowOverride ?? activeWorkflowId}
        initialWidth={savedAiWidth}
        onClose={closeBuildWithAi}
        onKeyCreated={() => void router.invalidate()}
      />
    </div>
  );
}
