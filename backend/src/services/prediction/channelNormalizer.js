const CANONICAL_CHANNELS = new Set(["instagram", "facebook", "twitter", "linkedin", "gbp"]);

/**
 * Normalizes platform/channel aliases to canonical SteadyPost channel keys.
 * Defaults unknown/empty values to "instagram" for feature/prior lookups.
 */
function normalizeChannel(channel) {
  const raw = String(channel || "instagram").trim().toLowerCase();
  if (raw === "x" || raw === "twitter/x") return "twitter";
  if (raw === "google" || raw === "google_business" || raw === "google_business_profile") return "gbp";
  if (CANONICAL_CHANNELS.has(raw)) return raw;
  return "instagram";
}

/**
 * Normalizes an optional filter channel without coercing unknown non-empty
 * strings to "instagram" (returns null when unset).
 */
function normalizeChannelFilter(channel) {
  if (channel === null || channel === undefined) return null;
  const raw = String(channel).trim().toLowerCase();
  if (!raw) return null;
  if (raw === "x" || raw === "twitter/x") return "twitter";
  if (raw === "google" || raw === "google_business" || raw === "google_business_profile") return "gbp";
  return raw;
}

module.exports = {
  CANONICAL_CHANNELS,
  normalizeChannel,
  normalizeChannelFilter,
};
