import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { connectedPlatformKeys } from "./platforms.js";

describe("connectedPlatformKeys", () => {
  it("lists each platform once, in the app's order", () => {
    assert.deepEqual(connectedPlatformKeys(["instagram", "facebook", "facebook"]), ["facebook", "instagram"]);
  });
  it("reads social accounts and treats google_business as Google Business", () => {
    assert.deepEqual(
      connectedPlatformKeys([{ platform: "google_business" }, { platform: "linkedin" }]),
      ["linkedin", "gbp"]
    );
  });
  it("drops unknown platforms and copes with nothing", () => {
    assert.deepEqual(connectedPlatformKeys(["myspace"]), []);
    assert.deepEqual(connectedPlatformKeys(undefined), []);
    assert.deepEqual(connectedPlatformKeys(null), []);
  });
});
