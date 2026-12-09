// What the Published post panel shows for a post from GET /posts/:id/live (#29).

/** A Facebook address we may link to or embed: https on facebook.com only. */
export function isFacebookUrl(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" && (hostname === "facebook.com" || hostname.endsWith(".facebook.com"));
  } catch {
    return false;
  }
}

/** Facebook's embedded-post frame for a permalink, or null if it isn't a Facebook address. */
export function facebookEmbedSrc(permalinkUrl, width = 500) {
  if (!isFacebookUrl(permalinkUrl)) return null;
  const params = new URLSearchParams({ href: permalinkUrl, show_text: "true", width: String(width) });
  return `https://www.facebook.com/plugins/post.php?${params}`;
}

/**
 * How to show the post:
 * - "simulated": a sandbox publish, so there is no real post to show
 * - "embed": Facebook's own embedded post
 * - "card": our own card with the post's text, media and metrics (no embed
 *   available, or the embed was blocked or didn't load)
 */
export function livePostMode(live, { embedFailed = false } = {}) {
  if (!live) return null;
  if (live.simulated) return "simulated";
  if (live.embeddable && !embedFailed && facebookEmbedSrc(live.permalinkUrl)) return "embed";
  return "card";
}

/** The "Open on …" link for a real post, or null when there is nothing safe to link to. */
export function livePostLink(live) {
  if (!live || live.simulated || !live.permalinkUrl) return null;
  const channel = String(live.channel || "").toLowerCase();
  if (channel === "facebook") {
    return isFacebookUrl(live.permalinkUrl) ? { href: live.permalinkUrl, label: "Open on Facebook" } : null;
  }
  try {
    return new URL(live.permalinkUrl).protocol === "https:" ? { href: live.permalinkUrl, label: "Open post" } : null;
  } catch {
    return null;
  }
}
