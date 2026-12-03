// SPDX-License-Identifier: AGPL-3.0-only

import { createRootRoute, HeadContent, Outlet, ScriptOnce, Scripts } from "@tanstack/react-router";
import { Toaster, TooltipProvider, UiLabelsProvider } from "@zerodot/ui";
import { useEffect } from "react";
import appCss from "../app.css?url";
import { getLocale, m } from "../lib/i18n";
import { startThemeSync, themeInitScript } from "../lib/theme";
import { getFeedbackWidgetFn } from "../server/feedback-fns";

export const Route = createRootRoute({
  loader: () => getFeedbackWidgetFn(),
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: m.app_title() },
    ],
    links: [
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "stylesheet", href: appCss },
    ],
  }),
  component: RootDocument,
});

function RootDocument() {
  useEffect(startThemeSync, []);
  return (
    <html lang={getLocale()} suppressHydrationWarning>
      <head>
        {/* Sets the theme before first paint, so the page does not flash. */}
        <ScriptOnce>{themeInitScript}</ScriptOnce>
        <HeadContent />
      </head>
      <body>
        <UiLabelsProvider
          labels={{
            close: m.ui_close(),
            loading: m.ui_loading(),
            showOptions: m.ui_show_options(),
            search: m.ui_search(),
          }}
        >
          <TooltipProvider>
            {/* A bottom sheet pushes this page back. See the Drawer of @zerodot/ui. */}
            <div data-vaul-drawer-wrapper className="min-h-svh bg-background">
              <Outlet />
            </div>
          </TooltipProvider>
          <Toaster />
        </UiLabelsProvider>
        <Scripts />
      </body>
    </html>
  );
}
