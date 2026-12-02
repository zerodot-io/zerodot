// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from "react";
import { Toaster as Sonner, toast } from "sonner";

/** The app sets a `dark` class on the html element. Sonner must follow it, not the OS. */
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}
const isDark = () => document.documentElement.classList.contains("dark");

function Toaster() {
  const dark = useSyncExternalStore(subscribe, isDark, () => false);
  return (
    <Sonner
      theme={dark ? "dark" : "light"}
      toastOptions={{
        classNames: { warning: "!text-foreground", description: "!text-muted-foreground" },
      }}
      position="top-center"
      richColors
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--foreground)",
          "--normal-border": "var(--border)",
          // Only an error has color. The other types look like a normal toast.
          "--success-bg": "var(--popover)",
          "--success-text": "var(--foreground)",
          "--success-border": "var(--border)",
          "--info-bg": "var(--popover)",
          "--info-text": "var(--foreground)",
          "--info-border": "var(--border)",
          "--warning-bg": "var(--popover)",
          "--warning-text": "var(--foreground)",
          "--warning-border": "var(--border)",
          "--error-bg": "color-mix(in oklab, var(--destructive) 8%, var(--popover))",
          "--error-text": "var(--destructive)",
          "--error-border": "color-mix(in oklab, var(--destructive) 30%, var(--popover))",
        } as React.CSSProperties
      }
    />
  );
}

export { Toaster, toast };
