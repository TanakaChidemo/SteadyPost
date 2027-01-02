// Helpers for showing a published post as it appears on its platform (#29).

const SIMULATED_ID = /^(ext_|mock_)|^[a-z_]+_post_\d+_\d+$/;

/**
 * Whether a published post went through a sandbox simulator rather than a real
 * platform. Posts published before #29 have no `publishSimulated` flag, so the
 * simulator's id patterns (`ext_facebook_…`, `facebook_post_<time>_<n>`) count too.
 */
function isSimulatedPublish(post) {
  if (!post) return false;
  if (post.publishSimulated) return true;
  return typeof post.externalPostId === "string" && SIMULATED_ID.test(post.externalPostId);
}

/** A permalink the frontend may link to and embed: https on facebook.com only. */
function isFacebookPermalink(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" && (hostname === "facebook.com" || hostname.endsWith(".facebook.com"));
  } catch {
    return false;
  }
}

/** A safe Instagram permalink: https on instagram.com only. */
function isInstagramPermalink(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" && (hostname === "instagram.com" || hostname.endsWith(".instagram.com"));
  } catch {
    return false;
  }
}

module.exports = { isSimulatedPublish, isFacebookPermalink, isInstagramPermalink };
