import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { businessLogoSrc } from "./businessLogo.js";

describe("businessLogoSrc", () => {
  it("shows an https logo, such as a Cloudinary image", () => {
    const url = "https://res.cloudinary.com/demo/image/upload/v1/steadypost/logos/rosies.png";
    assert.equal(businessLogoSrc(url), url);
  });
  it("falls back to the placeholder for no logo or an unsafe address", () => {
    assert.equal(businessLogoSrc(null), null);
    assert.equal(businessLogoSrc(""), null);
    assert.equal(businessLogoSrc("http://example.com/logo.png"), null);
    assert.equal(businessLogoSrc("javascript:alert(1)"), null);
    assert.equal(businessLogoSrc("not a url"), null);
  });
});
