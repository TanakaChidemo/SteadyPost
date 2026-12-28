import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { safeReturnPath } from "./signInReturn.js";

describe("safeReturnPath", () => {
  it("keeps a page in the app, with its query", () => {
    assert.equal(safeReturnPath("/invitations/accept?token=abc"), "/invitations/accept?token=abc");
  });

  it("never goes to another site", () => {
    for (const path of ["https://evil.example", "//evil.example/x", "/\\evil.example", "javascript:alert(1)"]) {
      assert.equal(safeReturnPath(path), null, path);
    }
  });

  it("ignores the landing page, the sign-in pages and missing values", () => {
    for (const path of ["/", "/auth/callback?accessToken=x", "/auth/link", "", null, undefined]) {
      assert.equal(safeReturnPath(path), null, String(path));
    }
  });
});

describe("rememberSignInReturn / takeSignInReturn", () => {
  function fakeWindow(pathname) {
    const store = new Map();
    globalThis.window = {
      location: { pathname, search: "" },
      sessionStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, v),
        removeItem: (k) => store.delete(k),
      },
    };
  }

  it("returns to the link that asked for sign-in, not the page it was on", async () => {
    const { rememberSignInReturn, takeSignInReturn } = await import("./signInReturn.js");
    fakeWindow("/");
    rememberSignInReturn("/dashboard/content");
    assert.equal(takeSignInReturn(), "/dashboard/content");
    delete globalThis.window;
  });

  it("falls back to the current page when no link is given", async () => {
    const { rememberSignInReturn, takeSignInReturn } = await import("./signInReturn.js");
    fakeWindow("/invitations/accept");
    rememberSignInReturn();
    assert.equal(takeSignInReturn(), "/invitations/accept");
    delete globalThis.window;
  });
});
