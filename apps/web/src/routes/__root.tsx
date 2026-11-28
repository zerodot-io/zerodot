// SPDX-License-Identifier: AGPL-3.0-only

import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { Toaster, TooltipProvider, UiLabelsProvider } from "@zerodot/ui";
import appCss from "../app.css?url";
import { getLocale, m } from "../lib/i18n";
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
  return (
    <html lang={getLocale()}>
      <head>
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
            <Outlet />
          </TooltipProvider>
          <Toaster />
        </UiLabelsProvider>
        <Scripts />
      </body>
    </html>
  );
}
