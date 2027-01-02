const MAX_INSTAGRAM_CAROUSEL_ITEMS = 10;

function isInstagramPlatform(platformOrAccount) {
  const raw =
    typeof platformOrAccount === "string"
      ? platformOrAccount
      : platformOrAccount?.platform || platformOrAccount?.channel || "";
  return String(raw).toLowerCase().trim() === "instagram";
}

function isPublicHttpsUrl(url) {
  if (typeof url !== "string" || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Validates an Instagram post's media before queueing or publishing (#31).
 * Returns a plain user-facing error message, or null when valid.
 */
function validateInstagramPost({ mediaUrls = [], isLive = false } = {}) {
  const list = Array.isArray(mediaUrls) ? mediaUrls.filter((u) => typeof u === "string" && u.trim()) : [];

  if (list.length === 0) {
    return "Instagram posts require at least one photo. Add an image before publishing.";
  }

  if (list.length > MAX_INSTAGRAM_CAROUSEL_ITEMS) {
    return `Instagram supports up to ${MAX_INSTAGRAM_CAROUSEL_ITEMS} photos per carousel post.`;
  }

  if (isLive) {
    if (list.some((url) => url.trim().startsWith("data:"))) {
      return "Instagram cannot publish inline image data. Re-upload your photo so it has a public HTTPS URL.";
    }
    if (list.some((url) => !isPublicHttpsUrl(url))) {
      return "Instagram requires publicly accessible HTTPS image URLs.";
    }
  }

  return null;
}

module.exports = {
  MAX_INSTAGRAM_CAROUSEL_ITEMS,
  isInstagramPlatform,
  isPublicHttpsUrl,
  validateInstagramPost,
};
