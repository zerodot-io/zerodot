// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext } from "react";

export type BuildWithAiTab = "chat" | "mcp";

export type OpenBuildWithAiOptions = {
  tab?: BuildWithAiTab;
  workflowId?: string;
};

export type ProjectSidebarState = {
  /** True when the desktop floating navigation rail is collapsed. */
  sidebarHidden: boolean;
  /** Opens the About zerodot dialog managed by the project layout. */
  openAbout: () => void;
  /** True when the permanent right AI sidebar is expanded on desktop. */
  aiOpen: boolean;
  /** Ensures the right AI sidebar is open (or opens the mobile drawer) and focuses it. */
  openBuildWithAi: (options?: OpenBuildWithAiOptions) => void;
  /** Collapses the right AI sidebar (or closes the mobile drawer). */
  closeBuildWithAi: () => void;
  /** Workflow currently open in the editor, if any. */
  activeWorkflowId: string | undefined;
  /** Registers or clears the active editor workflow id. */
  setActiveWorkflowId: (workflowId: string | undefined) => void;
};

export const ProjectSidebarContext = createContext<ProjectSidebarState>({
  sidebarHidden: false,
  openAbout: () => undefined,
  aiOpen: true,
  openBuildWithAi: () => undefined,
  closeBuildWithAi: () => undefined,
  activeWorkflowId: undefined,
  setActiveWorkflowId: () => undefined,
});

/** Reads the floating sidebar state and layout actions from the nearest project layout. */
export function useProjectSidebar() {
  return useContext(ProjectSidebarContext);
}
