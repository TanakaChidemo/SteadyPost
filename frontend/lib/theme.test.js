import { describe, it } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {
  DEFAULT_THEME,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  isThemedRoute,
  nextTheme,
  normaliseTheme,
  readStoredTheme,
} from "./theme.js";

const storage = (value) => ({ getItem: (key) => (key === THEME_STORAGE_KEY ? value : null) });

describe("theme", () => {
  it("defaults to dark", () => {
    assert.equal(DEFAULT_THEME, "dark");
    assert.equal(normaliseTheme(undefined), "dark");
    assert.equal(normaliseTheme("sepia"), "dark");
  });

  it("toggles between light and dark", () => {
    assert.equal(nextTheme("dark"), "light");
    assert.equal(nextTheme("light"), "dark");
    assert.equal(nextTheme("nonsense"), "light");
  });

  it("reads the saved theme, falling back when storage is empty or blocked", () => {
    assert.equal(readStoredTheme(storage("light")), "light");
    assert.equal(readStoredTheme(storage(null)), "dark");
    assert.equal(readStoredTheme(storage("blue")), "dark");
    assert.equal(readStoredTheme({ getItem: () => { throw new Error("blocked"); } }), "dark");
    assert.equal(readStoredTheme(undefined), "dark");
  });

  it("sets the saved theme on <html> before paint", () => {
    const run = (localStorage) => {
      const attrs = {};
      const document = { documentElement: { setAttribute: (k, v) => (attrs[k] = v) } };
      vm.runInNewContext(THEME_INIT_SCRIPT, { document, localStorage });
      return attrs["data-theme"];
    };
    assert.equal(run(storage("light")), "light");
    assert.equal(run(storage("dark")), "dark");
    assert.equal(run(storage("<script>")), "dark");
    assert.equal(run({ getItem: () => { throw new Error("blocked"); } }), "dark");
  });

  it("knows which pages are restyled", () => {
    assert.equal(isThemedRoute("/dashboard"), true);
    assert.equal(isThemedRoute("/dashboard/content"), true);
    assert.equal(isThemedRoute("/dashboard/campaigns"), true);
    assert.equal(isThemedRoute("/dashboard/accounts"), false);
  });
});
