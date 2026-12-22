const crypto = require("crypto");
const smartLinkModel = require("../models/smartLink.model");
const { normalizeTelegramHandle } = require("../validation/businessProfile");

const SLUG_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ";
const SLUG_LENGTH = 8;
const MAX_SLUG_RETRIES = 6;

function generateSlug(length = SLUG_LENGTH) {
  const bytes = crypto.randomBytes(length);
  let slug = "";
  for (let i = 0; i < length; i += 1) {
    slug += SLUG_ALPHABET[bytes[i] % SLUG_ALPHABET.length];
  }
  return slug;
}

function getPublicFrontendUrl() {
  return (process.env.PUBLIC_APP_URL || process.env.FRONTEND_URL || "http://localhost:3000").replace(/\/+$/, "");
}

function getPublicBackendUrl() {
  return (
    process.env.PUBLIC_API_URL ||
    process.env.BACKEND_URL ||
    `http://localhost:${process.env.PORT || 4000}`
  ).replace(/\/+$/, "");
}

function buildLandingUrl(shortSlug) {
  return `${getPublicFrontendUrl()}/p/${encodeURIComponent(shortSlug)}`;
}

function buildShortRedirectUrl(shortSlug) {
  return `${getPublicBackendUrl()}/l/${encodeURIComponent(shortSlug)}`;
}

function sanitizePhoneForTel(raw) {
  const cleaned = String(raw || "").replace(/[^\d+]/g, "");
  const digits = cleaned.replace(/\D/g, "");
  if (digits.length < 6 || digits.length > 18) return null;
  return cleaned.startsWith("+") ? `+${digits}` : digits;
}

function buildTelegramUrl(rawHandle, prefillText = "") {
  const username = normalizeTelegramHandle(rawHandle);
  if (!username || !/^[a-zA-Z0-9_]{5,32}$/.test(username)) return null;
  const base = `https://t.me/${username}`;
  const trimmed = String(prefillText || "").trim().slice(0, 300);
  return trimmed ? `${base}?text=${encodeURIComponent(trimmed)}` : base;
}

function buildCallUrl(rawPhone) {
  const tel = sanitizePhoneForTel(rawPhone);
  return tel ? `tel:${tel}` : null;
}

function isSafeHttpUrl(url) {
  try {
    const parsed = new URL(String(url || "").trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Adds computed public URLs and combined conversion count to a SmartLink record.
 */
function serializeSmartLink(link) {
  if (!link) return null;
  const clickCount = Number(link.clickCount) || 0;
  const formSubmissionCount = Number(link.formSubmissionCount) || 0;
  const actionClickCount = Number(link.actionClickCount) || 0;
  return {
    ...link,
    clickCount,
    formSubmissionCount,
    actionClickCount,
    totalConversions: formSubmissionCount + actionClickCount,
    url: buildLandingUrl(link.shortSlug),
    shortRedirectUrl: buildShortRedirectUrl(link.shortSlug),
  };
}

/**
 * Resolves effective Telegram and Call action links for a post's SmartLink,
 * checking per-post `actionTarget` first and falling back to workspace contact defaults.
 */
function resolveActionLinks({ smartLink, businessProfile, post }) {
  const contact = businessProfile?.contact || {};
  const postTitle = String(post?.content?.title || "").trim();
  const prefill = postTitle && postTitle !== "Untitled Post"
    ? `Hi! I'm reaching out about "${postTitle}".`
    : "Hi! I saw your post and would like to inquire.";

  const rawTelegram =
    smartLink?.mode === "telegram" && smartLink?.actionTarget
      ? smartLink.actionTarget
      : contact.telegram || "";
  const rawPhone =
    smartLink?.mode === "call" && smartLink?.actionTarget
      ? smartLink.actionTarget
      : contact.phone || "";

  const telegramUsername = normalizeTelegramHandle(rawTelegram);
  const telegramUrl = buildTelegramUrl(telegramUsername, prefill);
  const sanitizedPhone = sanitizePhoneForTel(rawPhone);
  const callUrl = buildCallUrl(rawPhone);

  return {
    telegramUsername: telegramUrl ? telegramUsername : null,
    telegramUrl,
    phone: callUrl ? sanitizedPhone : null,
    callUrl,
  };
}

/**
 * Idempotently guarantees a Post has a SmartLink (F25).
 * Safe to call at post creation time and as a lazy backfill for legacy posts.
 */
async function ensureForPost(post) {
  const postId = post?.id || post?._id;
  const workspaceId = post?.workspaceId;
  if (!postId || !workspaceId) return null;

  const existing = await smartLinkModel.findPrimaryByPostId(postId);
  if (existing) return serializeSmartLink(existing);

  for (let attempt = 0; attempt < MAX_SLUG_RETRIES; attempt += 1) {
    const shortSlug = generateSlug();
    try {
      const created = await smartLinkModel.create({
        workspaceId,
        postId,
        shortSlug,
        destinationUrl: buildLandingUrl(shortSlug),
        mode: "form",
        enabled: true,
      });
      return serializeSmartLink(created);
    } catch (err) {
      if (err && err.code === 11000) {
        const raceWinner = await smartLinkModel.findPrimaryByPostId(postId);
        if (raceWinner) return serializeSmartLink(raceWinner);
        continue;
      }
      throw err;
    }
  }

  throw new Error("Could not generate a unique smart link slug after retries");
}

/**
 * Ensures SmartLinks exist for a batch of posts and returns Map<postId, serializedSmartLink>.
 */
async function ensureForPosts(posts) {
  const list = (posts || []).filter((p) => p && (p.id || p._id) && p.workspaceId);
  const byPostId = new Map();
  if (list.length === 0) return byPostId;

  const postIds = list.map((p) => p.id || p._id);
  const existing = await smartLinkModel.findByPostIds(postIds);
  for (const link of existing) {
    if (!byPostId.has(link.postId)) {
      byPostId.set(link.postId, serializeSmartLink(link));
    }
  }

  const missing = list.filter((p) => !byPostId.has(p.id || p._id));
  if (missing.length > 0) {
    const created = await Promise.all(missing.map((p) => ensureForPost(p)));
    for (const link of created) {
      if (link) byPostId.set(link.postId, link);
    }
  }

  return byPostId;
}

module.exports = {
  generateSlug,
  getPublicFrontendUrl,
  getPublicBackendUrl,
  buildLandingUrl,
  buildShortRedirectUrl,
  buildTelegramUrl,
  buildCallUrl,
  sanitizePhoneForTel,
  isSafeHttpUrl,
  serializeSmartLink,
  resolveActionLinks,
  ensureForPost,
  ensureForPosts,
};
