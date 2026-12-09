import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { facebookEmbedSrc, isFacebookUrl, livePostLink, livePostMode } from "./livePost.js";

const PERMALINK = "https://www.facebook.com/123456/posts/789";
const LIVE = { channel: "facebook", simulated: false, embeddable: true, permalinkUrl: PERMALINK };

describe("isFacebookUrl", () => {
  it("accepts https facebook.com addresses", () => {
    assert.equal(isFacebookUrl(PERMALINK), true);
    assert.equal(isFacebookUrl("https://facebook.com/photo.php?fbid=1"), true);
  });

  it("rejects other schemes, look-alike hosts and junk", () => {
    assert.equal(isFacebookUrl("http://www.facebook.com/1"), false);
    assert.equal(isFacebookUrl("https://facebook.com.evil.example/1"), false);
    assert.equal(isFacebookUrl("https://notfacebook.com/1"), false);
    assert.equal(isFacebookUrl("javascript:alert(1)"), false);
    assert.equal(isFacebookUrl(null), false);
  });
});

describe("facebookEmbedSrc", () => {
  it("builds the embedded-post address with the permalink encoded", () => {
    const src = new URL(facebookEmbedSrc(PERMALINK));
    assert.equal(src.origin + src.pathname, "https://www.facebook.com/plugins/post.php");
    assert.equal(src.searchParams.get("href"), PERMALINK);
    assert.equal(src.searchParams.get("show_text"), "true");
    assert.equal(src.searchParams.get("width"), "500");
  });

  it("refuses addresses that aren't Facebook's", () => {
    assert.equal(facebookEmbedSrc("https://example.com/post"), null);
    assert.equal(facebookEmbedSrc(undefined), null);
  });
});

describe("livePostMode", () => {
  it("embeds a real, embeddable Facebook post", () => {
    assert.equal(livePostMode(LIVE), "embed");
  });

  it("shows simulated publishes as simulated, whatever else is set", () => {
    assert.equal(livePostMode({ ...LIVE, simulated: true }), "simulated");
  });

  it("falls back to the card when the embed failed or isn't possible", () => {
    assert.equal(livePostMode(LIVE, { embedFailed: true }), "card");
    assert.equal(livePostMode({ ...LIVE, embeddable: false }), "card");
    assert.equal(livePostMode({ ...LIVE, permalinkUrl: null }), "card");
    assert.equal(livePostMode({ ...LIVE, permalinkUrl: "https://example.com/x" }), "card");
  });

  it("is null before the post has loaded", () => {
    assert.equal(livePostMode(null), null);
  });
});

describe("livePostLink", () => {
  it("links real Facebook posts", () => {
    assert.deepEqual(livePostLink(LIVE), { href: PERMALINK, label: "Open on Facebook" });
  });

  it("has no link for simulated posts or missing or unsafe addresses", () => {
    assert.equal(livePostLink({ ...LIVE, simulated: true }), null);
    assert.equal(livePostLink({ ...LIVE, permalinkUrl: null }), null);
    assert.equal(livePostLink({ ...LIVE, permalinkUrl: "https://facebook.com.evil.example/1" }), null);
    assert.equal(livePostLink({ channel: "twitter", permalinkUrl: "javascript:alert(1)" }), null);
    assert.equal(livePostLink(null), null);
  });

  it("gives other platforms a plain https link", () => {
    assert.deepEqual(livePostLink({ channel: "twitter", permalinkUrl: "https://x.com/i/web/status/1" }), {
      href: "https://x.com/i/web/status/1",
      label: "Open post",
    });
  });
});
