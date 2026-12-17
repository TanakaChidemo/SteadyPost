"use client";

import React, { useEffect, useState } from "react";
import { SunIcon, MoonIcon } from "./Icons";
import { THEME_STORAGE_KEY, nextTheme, normaliseTheme } from "../lib/theme";

/** Switches between the light and dark themes and remembers the choice. */
export function ThemeToggle({ className = "" }) {
  // null until mounted: the theme is set on <html> before React runs.
  const [theme, setTheme] = useState(null);

  useEffect(() => {
    setTheme(normaliseTheme(document.documentElement.getAttribute("data-theme")));
    // A change in another tab applies here too.
    const onStorage = (e) => {
      if (e.key !== THEME_STORAGE_KEY) return;
      const next = normaliseTheme(e.newValue);
      document.documentElement.setAttribute("data-theme", next);
      setTheme(next);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  function toggle() {
    const next = nextTheme(theme);
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Storage blocked: the theme still changes for this visit.
    }
    setTheme(next);
  }

  const label = theme === "light" ? "Switch to dark theme" : "Switch to light theme";
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={label}
      title={label}
      className={`w-9 h-9 rounded-lg flex items-center justify-center text-muted hover:text-fg hover:bg-surface-2 border border-transparent hover:border-line focus:outline-none focus-visible:ring-2 focus-visible:ring-accent transition ${className}`}
    >
      {theme === "light" ? <MoonIcon className="w-4 h-4" /> : <SunIcon className="w-4 h-4" />}
    </button>
  );
}
