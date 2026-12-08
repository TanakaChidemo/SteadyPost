// Pure helpers behind the Draft Feed View and the shared feed post preview.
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

export function isVideoUrl(url) {
  return typeof url === "string" && url.startsWith("data:video");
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
  const targets = (draft?.targetAccountIds || []).map(byId).filter(Boolean);
  if (targets.length > 0) return targets;
  const single = draft?.socialAccountId && byId(draft.socialAccountId);
  if (single) return [single];
  const channel = normalizePlatformId(draft?.channel);
  return socialAccounts.filter((a) => normalizePlatformId(a.platform) === channel);
}

/**
 * One entry per feed platform the draft targets, each with the draft's first
 * account on that platform. A draft whose channel has no connected account
 * still shows under its channel, with no account.
 */
export function draftTargets(draft, socialAccounts = []) {
  const targets = new Map();
  for (const account of draftAccounts(draft, socialAccounts)) {
    const platform = normalizePlatformId(account.platform);
    if (FEED_PLATFORMS.includes(platform) && !targets.has(platform)) {
      targets.set(platform, { platform, account });
    }
  }
  const channel = normalizePlatformId(draft?.channel);
  if (targets.size === 0 && FEED_PLATFORMS.includes(channel)) {
    targets.set(channel, { platform: channel, account: null });
  }
  return [...targets.values()];
}

/** Feed platforms at least one draft targets, in switcher order. */
export function feedPlatforms(drafts = [], socialAccounts = []) {
  const used = new Set(drafts.flatMap((d) => draftTargets(d, socialAccounts).map((t) => t.platform)));
  return FEED_PLATFORMS.filter((p) => used.has(p));
}

/** The drafts in one platform's feed, each with the account it would post as there. */
export function feedFor(platform, drafts = [], socialAccounts = []) {
  return drafts.flatMap((draft) => {
    const target = draftTargets(draft, socialAccounts).find((t) => t.platform === platform);
    return target ? [{ draft, account: target.account }] : [];
  });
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
