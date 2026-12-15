import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { aiStartPlatforms, connectedPlatformKeys } from "./platforms.js";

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

import { groupAccountsByPlatform } from "./platforms.js";

describe("groupAccountsByPlatform", () => {
  it("groups pages under their platform, in the app's order", () => {
    assert.deepEqual(
      groupAccountsByPlatform([
        { platform: "instagram", displayName: "@rosiesbakes" },
        { platform: "facebook", displayName: "Town" },
        { platform: "google_business", displayName: "Rosie's on Main St" },
        { platform: "facebook", displayName: "City" },
      ]),
      [
        { key: "facebook", names: ["Town", "City"] },
        { key: "instagram", names: ["@rosiesbakes"] },
        { key: "gbp", names: ["Rosie's on Main St"] },
      ]
    );
  });
  it("names unnamed pages and drops unknown platforms", () => {
    assert.deepEqual(groupAccountsByPlatform([{ platform: "linkedin" }, { platform: "myspace", displayName: "x" }]), [
      { key: "linkedin", names: ["Unnamed page"] },
    ]);
    assert.deepEqual(groupAccountsByPlatform(null), []);
  });
});

describe("aiStartPlatforms", () => {
  it("starts with the platforms the post goes to", () => {
    assert.deepEqual(aiStartPlatforms(["facebook", "instagram"], ["instagram"]), ["instagram"]);
  });
  it("ignores selected platforms that aren't connected", () => {
    assert.deepEqual(aiStartPlatforms(["facebook"], ["instagram", "facebook"]), ["facebook"]);
  });
  it("falls back to everything connected, then to Facebook", () => {
    assert.deepEqual(aiStartPlatforms([{ platform: "google_business" }, { platform: "facebook" }], []), ["facebook", "gbp"]);
    assert.deepEqual(aiStartPlatforms([], ["instagram"]), ["facebook"]);
  });
});
