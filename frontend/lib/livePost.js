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

/** An Instagram address we may link to: https on instagram.com only. */
export function isInstagramUrl(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" && (hostname === "instagram.com" || hostname.endsWith(".instagram.com"));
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
 * Where a just-published post is, from GET /publish/status/:id: "ready" once
 * it is published, "failed" when publishing gave up, otherwise "waiting"
 * (publishing, or "scheduled" between retries).
 */
export function publishPhase(status) {
  if (status === "published") return "ready";
  if (status === "failed") return "failed";
  return "waiting";
}

/** Whether Facebook's own embedded post can be offered for this post. */
export function canEmbed(live) {
  return Boolean(live && !live.simulated && live.embeddable && facebookEmbedSrc(live.permalinkUrl));
}

/**
 * How to show the post:
 * - "simulated": a sandbox publish, so there is no real post to show
 * - "card": our own card with the post's real text, media and metrics. The
 *   default: while the Meta app is in Development mode, Facebook's embed
 *   shows its posts as unavailable to anyone without a role on the app.
 * - "embed": Facebook's own embedded post, when asked for and possible, until
 *   it fails to load
 */
export function livePostMode(live, { preferEmbed = false, embedFailed = false } = {}) {
  if (!live) return null;
  if (live.simulated) return "simulated";
  if (preferEmbed && !embedFailed && canEmbed(live)) return "embed";
  return "card";
}

/** The "Open on …" link for a real post, or null when there is nothing safe to link to. */
export function livePostLink(live) {
  if (!live || live.simulated || !live.permalinkUrl) return null;
  const channel = String(live.channel || "").toLowerCase();
  if (channel === "facebook") {
    return isFacebookUrl(live.permalinkUrl) ? { href: live.permalinkUrl, label: "Open on Facebook" } : null;
  }
  if (channel === "instagram") {
    return isInstagramUrl(live.permalinkUrl) ? { href: live.permalinkUrl, label: "Open on Instagram" } : null;
  }
  try {
    return new URL(live.permalinkUrl).protocol === "https:" ? { href: live.permalinkUrl, label: "Open post" } : null;
  } catch {
    return null;
  }
}
