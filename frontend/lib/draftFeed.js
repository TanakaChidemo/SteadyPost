// Pure helpers behind the Saved Drafts Feed and the shared feed post preview.
// Drafts are Post documents (status "draft"): text and media sit under
// `content`, and the accounts a draft is meant for are `targetAccountIds`,
// then `socialAccountId`, then any account on its `channel`.

/** Feed platforms in the order the platform switcher shows them. */
export const FEED_PLATFORMS = ["instagram", "facebook", "twitter", "linkedin", "gbp"];

/** How a Google Business call-to-action type reads on the post's button. */
export const GBP_CTA_LABELS = {
  LEARN_MORE: "Learn More",
  ORDER: "Order Online",
  BOOK: "Book",
  SHOP: "Shop",
  SIGN_UP: "Sign Up",
  CALL: "Call Now",
};

export const PLATFORM_LABELS = {
  instagram: "Instagram",
  facebook: "Facebook",
  twitter: "Twitter / X",
  linkedin: "LinkedIn",
  gbp: "GBP",
};

/** The same platform id the Content Studio uses, whatever alias or casing was stored. */
export function normalizePlatformId(platform) {
  const key = String(platform || "").toLowerCase().trim();
  if (key === "google_business" || key === "google") return "gbp";
  if (key === "x") return "twitter";
  return key;
}

export function platformLabel(platform) {
  const id = normalizePlatformId(platform);
  return PLATFORM_LABELS[id] || id;
}

/** A video: a video data URL, a Cloudinary video, or a link to a video file. */
export function isVideoUrl(url) {
  if (typeof url !== "string") return false;
  if (url.startsWith("data:")) return url.startsWith("data:video");
  return /\/video\/upload\//.test(url) || /\.(mp4|mov|m4v|webm)(\?|#|$)/i.test(url);
}

/** The media index to show: the selected one if it still exists, otherwise the first. */
export function safeMediaIndex(index, count) {
  return Number.isInteger(index) && index >= 0 && index < count ? index : 0;
}

export function draftId(draft) {
  return draft?.id ?? draft?._id;
}

export function draftContent(draft) {
  const content = draft?.content || {};
  return {
    title: content.title || "Untitled post",
    body: content.body || "",
    mediaUrls: Array.isArray(content.mediaUrls) ? content.mediaUrls : [],
  };
}

/**
 * The accounts a draft would post to, resolved the same way the editor does
 * when the draft is opened: its connected target accounts, else its single
 * account, else every connected account on its channel.
 */
export function draftAccounts(draft, socialAccounts = []) {
  const byId = (id) => socialAccounts.find((a) => a.id === id);
  // An id listed twice still means one destination.
  const targets = [...new Set(draft?.targetAccountIds || [])].map(byId).filter(Boolean);
  if (targets.length > 0) return targets;
  const single = draft?.socialAccountId && byId(draft.socialAccountId);
  if (single) return [single];
  const channel = normalizePlatformId(draft?.channel);
  return socialAccounts.filter((a) => normalizePlatformId(a.platform) === channel);
}

/**
 * One entry per feed platform the draft targets: every account it goes to on
 * that platform, and the first of them, which the preview shows. A draft whose
 * channel has no connected account still shows under its channel, with none.
 */
export function draftTargets(draft, socialAccounts = []) {
  const targets = new Map();
  for (const account of draftAccounts(draft, socialAccounts)) {
    const platform = normalizePlatformId(account.platform);
    if (!FEED_PLATFORMS.includes(platform)) continue;
    if (!targets.has(platform)) targets.set(platform, { platform, account, accounts: [] });
    targets.get(platform).accounts.push(account);
  }
  const channel = normalizePlatformId(draft?.channel);
  if (targets.size === 0 && FEED_PLATFORMS.includes(channel)) {
    targets.set(channel, { platform: channel, account: null, accounts: [] });
  }
  return [...targets.values()];
}

/** Feed platforms at least one draft targets, in switcher order. */
export function feedPlatforms(drafts = [], socialAccounts = []) {
  const used = new Set(drafts.flatMap((d) => draftTargets(d, socialAccounts).map((t) => t.platform)));
  return FEED_PLATFORMS.filter((p) => used.has(p));
}

/** Drafts that appear in no platform's feed, so they can still be listed. */
export function draftsWithoutFeed(drafts = [], socialAccounts = []) {
  return drafts.filter((d) => draftTargets(d, socialAccounts).length === 0);
}

/**
 * The drafts in one platform's feed, each with the account the preview shows
 * and every account the draft goes to there.
 */
export function feedFor(platform, drafts = [], socialAccounts = []) {
  return drafts.flatMap((draft) => {
    const target = draftTargets(draft, socialAccounts).find((t) => t.platform === platform);
    return target ? [{ draft, account: target.account, accounts: target.accounts }] : [];
  });
}

/** The selected accounts on one platform, in the order they were connected. */
export function selectedOnPlatform(socialAccounts = [], selectedIds = [], platform) {
  const id = normalizePlatformId(platform);
  return socialAccounts.filter((a) => normalizePlatformId(a.platform) === id && selectedIds.includes(a.id));
}

/**
 * The account the Draft Live Feed View shows for a platform: the one picked in
 * the destination list if it is still selected there, else the first selected
 * account on the platform, else any connected one on it.
 */
export function previewAccountFor(socialAccounts = [], selectedIds = [], platform, pickedId = null) {
  const selected = selectedOnPlatform(socialAccounts, selectedIds, platform);
  const id = normalizePlatformId(platform);
  return (
    selected.find((a) => a.id === pickedId) ||
    selected[0] ||
    socialAccounts.find((a) => normalizePlatformId(a.platform) === id) ||
    null
  );
}

/** Up to two initials for an avatar, from an account's display name. */
export function initials(name) {
  const words = String(name || "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/** A draft's saved Google Business options as the fields the GBP preview shows. */
export function gbpPreview(options) {
  if (!options) return null;
  const event = options.event || {};
  const schedule = event.schedule || {};
  const offer = options.offer || {};
  return {
    topicType: options.topicType || "STANDARD",
    eventTitle: event.title || "",
    startDate: formatDate(schedule.startDate || event.startDate),
    endDate: formatDate(schedule.endDate || event.endDate),
    couponCode: offer.couponCode || options.couponCode || "",
    redeemUrl: offer.redeemOnlineUrl || options.redeemOnlineUrl || "",
    terms: offer.termsConditions || options.termsConditions || "",
    ctaAction: options.callToAction?.actionType || "",
  };
}

function formatDate(date) {
  if (!date) return "";
  if (typeof date === "string") return date;
  if (date.year && date.month && date.day) {
    const pad = (n, w) => String(n).padStart(w, "0");
    return `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}`;
  }
  return "";
}
