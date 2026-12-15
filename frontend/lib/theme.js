// Light and dark themes. The choice is kept in localStorage and set as
// data-theme on <html>; globals.css maps it to the colour tokens.

export const THEME_STORAGE_KEY = "steadypost.theme";
export const THEMES = ["dark", "light"];
export const DEFAULT_THEME = "dark";

/** A known theme, or the default for anything else. */
export function normaliseTheme(value) {
  return THEMES.includes(value) ? value : DEFAULT_THEME;
}

export function nextTheme(theme) {
  return normaliseTheme(theme) === "dark" ? "light" : "dark";
}

/** The saved theme; the default when nothing is saved or storage is blocked. */
export function readStoredTheme(storage) {
  try {
    return normaliseTheme(storage?.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

/**
 * Runs in <head> before the page paints, so a saved light theme doesn't flash
 * dark first. Kept in step with readStoredTheme.
 */
export const THEME_INIT_SCRIPT = `(function(){var t="${DEFAULT_THEME}";try{var s=localStorage.getItem("${THEME_STORAGE_KEY}");if(s==="light"||s==="dark")t=s}catch(e){}document.documentElement.setAttribute("data-theme",t)})();`;

// Dashboard pages restyled with the theme tokens. The others keep their dark
// look (their area is pinned dark) until they're refreshed too.
export const THEMED_ROUTES = ["/dashboard", "/dashboard/content", "/dashboard/campaigns"];

export function isThemedRoute(pathname) {
  return THEMED_ROUTES.includes(pathname);
}
