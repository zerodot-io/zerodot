// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark" | "system";

const THEME_KEY = "zerodot-theme";

export const themes: readonly Theme[] = ["light", "dark", "system"];

export function isTheme(value: unknown): value is Theme {
  return value === "light" || value === "dark" || value === "system";
}

const listeners = new Set<() => void>();

export function getTheme(): Theme {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return isTheme(value) ? value : "system";
  } catch {
    return "system";
  }
}

function systemDark(): boolean {
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/** Sets the dark class and color-scheme on the html element. */
function applyTheme(theme: Theme = getTheme()): void {
  const dark = theme === "dark" || (theme === "system" && systemDark());
  const root = document.documentElement;
  const scheme = dark ? "dark" : "light";
  if (root.classList.contains("dark") === dark && root.style.colorScheme === scheme) return;
  // Stop transitions for the switch, so colors change at once.
  const style = document.createElement("style");
  style.textContent = "*,*::before,*::after{transition:none!important}";
  document.head.appendChild(style);
  root.classList.toggle("dark", dark);
  root.style.colorScheme = scheme;
  // Force a reflow, so the browser applies the change before the style goes.
  void window.getComputedStyle(document.body).opacity;
  requestAnimationFrame(() => style.remove());
}

export function setTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage is blocked. The theme stays for this page only.
  }
  applyTheme(theme);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let syncStarted = false;

/** Starts one set of listeners for the OS theme and other tabs. Call it once in the root. */
export function startThemeSync(): void {
  if (syncStarted) return;
  syncStarted = true;
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const onMedia = () => {
    if (getTheme() === "system") applyTheme("system");
  };
  const onStorage = (event: StorageEvent) => {
    // A null key means localStorage.clear().
    if (event.key === THEME_KEY || event.key === null) {
      applyTheme();
      for (const listener of listeners) listener();
    }
  };
  media.addEventListener("change", onMedia);
  window.addEventListener("storage", onStorage);
  import.meta.hot?.dispose(() => {
    media.removeEventListener("change", onMedia);
    window.removeEventListener("storage", onStorage);
    syncStarted = false;
  });
}

export function useTheme(): [Theme, (theme: Theme) => void] {
  const theme = useSyncExternalStore(subscribe, getTheme, () => "system" as const);
  return [theme, setTheme];
}

function subscribeDark(listener: () => void): () => void {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

function getDarkSnapshot(): boolean {
  return document.documentElement.classList.contains("dark");
}

function getDarkServerSnapshot(): boolean {
  return false;
}

/** True when the html element has the dark class. Follows every change. */
export function useIsDark(): boolean {
  return useSyncExternalStore(subscribeDark, getDarkSnapshot, getDarkServerSnapshot);
}

/** Inline script for the head. It runs before first paint, so the page does not flash. */
export const themeInitScript = `(function(){var t=null;try{t=localStorage.getItem(${JSON.stringify(THEME_KEY)})}catch(e){}try{var d=t==="dark"||((t!=="light")&&matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;if(d)r.classList.add("dark");r.style.colorScheme=d?"dark":"light"}catch(e){}})()`;
