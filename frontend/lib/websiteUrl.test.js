import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isSocialProfileUrl, normaliseWebsiteUrl } from "./websiteUrl.js";

describe("normaliseWebsiteUrl", () => {
  it("adds https:// to a bare domain and leaves blanks empty", () => {
    assert.equal(normaliseWebsiteUrl("rosies.example"), "https://rosies.example");
    assert.equal(normaliseWebsiteUrl("  "), "");
  });
});

describe("isSocialProfileUrl", () => {
  it("spots social media profiles however they're typed", () => {
    for (const value of [
      "facebook.com",
      "https://www.facebook.com/rosiesbakery",
      "m.facebook.com/rosies",
      "fb.me/rosies",
      "instagram.com/rosies",
      "https://x.com/rosies",
      "twitter.com/rosies",
      "linkedin.com/company/rosies",
      "www.tiktok.com/@rosies",
      "FACEBOOK.COM.",
    ]) {
      assert.equal(isSocialProfileUrl(value), true, value);
    }
  });

  it("allows the business's own site, including lookalike names", () => {
    for (const value of ["", "rosies.example", "https://rosiesbakery.co.zw", "notfacebook.com", "facebook.com.example.org", "box.com"]) {
      assert.equal(isSocialProfileUrl(value), false, value);
    }
  });
});
