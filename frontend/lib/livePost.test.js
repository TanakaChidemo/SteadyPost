import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canEmbed, facebookEmbedSrc, isFacebookUrl, isInstagramUrl, livePostLink, livePostMode, publishPhase } from "./livePost.js";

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

describe("publishPhase", () => {
  it("is ready once published and failed once publishing gave up", () => {
    assert.equal(publishPhase("published"), "ready");
    assert.equal(publishPhase("failed"), "failed");
  });

  it("keeps waiting while publishing or between retries", () => {
    assert.equal(publishPhase("publishing"), "waiting");
    assert.equal(publishPhase("scheduled"), "waiting");
    assert.equal(publishPhase("approved"), "waiting");
    assert.equal(publishPhase(undefined), "waiting");
  });
});

describe("canEmbed", () => {
  it("is true only for real, embeddable posts with a Facebook permalink", () => {
    assert.equal(canEmbed(LIVE), true);
    assert.equal(canEmbed({ ...LIVE, simulated: true }), false);
    assert.equal(canEmbed({ ...LIVE, embeddable: false }), false);
    assert.equal(canEmbed({ ...LIVE, permalinkUrl: "https://example.com/x" }), false);
    assert.equal(canEmbed(null), false);
  });
});

describe("livePostMode", () => {
  it("shows our card by default", () => {
    assert.equal(livePostMode(LIVE), "card");
  });

  it("embeds a real, embeddable Facebook post when asked", () => {
    assert.equal(livePostMode(LIVE, { preferEmbed: true }), "embed");
  });

  it("shows simulated publishes as simulated, whatever else is set", () => {
    assert.equal(livePostMode({ ...LIVE, simulated: true }), "simulated");
    assert.equal(livePostMode({ ...LIVE, simulated: true }, { preferEmbed: true }), "simulated");
  });

  it("falls back to the card when the embed failed or isn't possible", () => {
    assert.equal(livePostMode(LIVE, { preferEmbed: true, embedFailed: true }), "card");
    assert.equal(livePostMode({ ...LIVE, embeddable: false }, { preferEmbed: true }), "card");
    assert.equal(livePostMode({ ...LIVE, permalinkUrl: null }, { preferEmbed: true }), "card");
    assert.equal(livePostMode({ ...LIVE, permalinkUrl: "https://example.com/x" }, { preferEmbed: true }), "card");
  });

  it("is null before the post has loaded", () => {
    assert.equal(livePostMode(null), null);
  });
});

describe("livePostLink", () => {
  it("links real Facebook posts", () => {
    assert.deepEqual(livePostLink(LIVE), { href: PERMALINK, label: "Open on Facebook" });
  });

  it("links real Instagram posts and rejects non-instagram URLs", () => {
    const igUrl = "https://www.instagram.com/p/C9abc123/";
    assert.equal(isInstagramUrl(igUrl), true);
    assert.equal(isInstagramUrl("https://instagram.com.evil.example/p/1"), false);
    assert.deepEqual(livePostLink({ channel: "instagram", simulated: false, permalinkUrl: igUrl }), {
      href: igUrl,
      label: "Open on Instagram",
    });
    assert.equal(
      livePostLink({ channel: "instagram", simulated: false, permalinkUrl: "https://example.com/p/1" }),
      null
    );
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
