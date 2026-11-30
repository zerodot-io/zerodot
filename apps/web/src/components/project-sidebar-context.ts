// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext } from "react";

export type ProjectSidebarState = {
  /** True when the desktop floating navigation rail is collapsed. */
  sidebarHidden: boolean;
  /** Opens the About zerodot dialog managed by the project layout. */
  openAbout: () => void;
};

export const ProjectSidebarContext = createContext<ProjectSidebarState>({
  sidebarHidden: false,
  openAbout: () => undefined,
});

/** Reads the floating sidebar state and layout actions from the nearest project layout. */
export function useProjectSidebar() {
  return useContext(ProjectSidebarContext);
}
