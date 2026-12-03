"use client";

import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";

// Light/dark switch. The choice lives on <html data-theme> and in localStorage ("assets-theme"),
// which the inline script in app/layout.tsx reads before first paint.
function subscribeTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}
const readTheme = (): "dark" | "light" => document.documentElement.dataset.theme === "light" ? "light" : "dark";
function setTheme(theme: "dark" | "light") {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem("assets-theme", theme); } catch { /* private mode: the choice lasts for this page only */ }
}

export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribeTheme, readTheme, () => "dark");
  return <button className="theme-toggle" type="button" aria-label="Toggle theme" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
    <span className={theme === "light" ? "toggle-active" : ""}><Sun size={18} /></span>
    <span className={theme === "dark" ? "toggle-active" : ""}><Moon size={18} /></span>
  </button>;
}
