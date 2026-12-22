const crypto = require("crypto");
const { z } = require("zod");
const smartLinkModel = require("../models/smartLink.model");
const inquiryModel = require("../models/inquiry.model");
const postModel = require("../models/post.model");
const workspaceModel = require("../models/workspace.model");
const businessProfileModel = require("../models/businessProfile.model");
const smartLinkService = require("../services/smartLink.service");
const {
  issueFormToken,
  sanitizePlainText,
  publicActionSchema,
  validatePublicSubmission,
} = require("../services/inquiryValidation.service");
const { normalizeTelegramHandle } = require("../validation/businessProfile");
const { reconcileSmartLinkConversion } = require("../services/metricsRecorder");

const DUPLICATE_WINDOW_MS = 5 * 60 * 1000;
const ACTION_DEDUP_WINDOW_MS = 15 * 60 * 1000;
const ACTION_DEDUP_MAX_ENTRIES = 5000;
const PUBLIC_POST_STATUSES = new Set(["published"]);

// In-memory TTL map keyed by hash(ip + userAgent + slug + action) so repeated
// Telegram/Call taps by the same visitor don't inflate actionClickCount or F06 scores.
const recentActionTaps = new Map();

function actionVisitorKey(req, slug, action) {
  const ip = req.ip || req.socket?.remoteAddress || "unknown";
  const ua = String(req.get?.("user-agent") || "").slice(0, 200);
  return crypto.createHash("sha256").update(`${ip}|${ua}|${slug}|${action}`).digest("hex").slice(0, 32);
}

function isDuplicateActionTap(key, now = Date.now()) {
  const expiresAt = recentActionTaps.get(key);
  if (expiresAt && expiresAt > now) {
    return true;
  }
  if (recentActionTaps.size >= ACTION_DEDUP_MAX_ENTRIES) {
    for (const [k, exp] of recentActionTaps.entries()) {
      if (exp <= now) recentActionTaps.delete(k);
    }
    if (recentActionTaps.size >= ACTION_DEDUP_MAX_ENTRIES) {
      const oldestKey = recentActionTaps.keys().next().value;
      if (oldestKey) recentActionTaps.delete(oldestKey);
    }
  }
  recentActionTaps.set(key, now + ACTION_DEDUP_WINDOW_MS);
  return false;
}

function clearActionDedupCache() {
  recentActionTaps.clear();
}

const updateSmartLinkSchema = z.object({
  mode: z.enum(smartLinkModel.SMART_LINK_MODES).optional(),
  ctaLabel: z
    .string()
    .max(80, "CTA label must be 80 characters or fewer")
    .transform(sanitizePlainText)
    .optional(),
  actionTarget: z
    .string()
    .max(120, "Action target is too long")
    .transform(sanitizePlainText)
    .optional(),
  destinationUrl: z.string().trim().max(2048).optional(),
  enabled: z.boolean().optional(),
});

/**
 * Resolves a public SmartLink along with its active workspace, published post, and profile.
 * Returns null if the link is missing/disabled, the workspace is archived, or the post
 * is not published (drafts, pending approval, and rejected posts are never public).
 */
async function resolveActivePublicLink(slug) {
  const cleanSlug = String(slug || "").trim();
  if (!cleanSlug || cleanSlug.length > 64) return null;

  const smartLink = await smartLinkModel.findBySlug(cleanSlug);
  if (!smartLink || smartLink.enabled === false) return null;

  const [workspace, post, businessProfile] = await Promise.all([
    workspaceModel.findById(smartLink.workspaceId),
    postModel.findById(smartLink.postId),
    businessProfileModel.findByWorkspaceId(smartLink.workspaceId),
  ]);

  if (!workspace || workspace.status === "archived" || !post) return null;
  if (!PUBLIC_POST_STATUSES.has(post.status)) return null;
  return { smartLink, workspace, post, businessProfile };
}

/**
 * GET /l/:slug (Public)
 * Records a click and redirects to the SteadyPost hosted landing page (or external
 * destinationUrl when mode === "redirect").
 */
async function redirectShortLink(req, res) {
  const resolved = await resolveActivePublicLink(req.params.slug);
  if (!resolved) {
    return res.status(404).json({ error: "Link not found or no longer active" });
  }

  const { smartLink } = resolved;
  if (req.method !== "HEAD") {
    await smartLinkModel.incrementClick(smartLink.shortSlug);
    reconcileSmartLinkConversion(smartLink.postId).catch(() => {});
  }

  if (smartLink.mode === "redirect" && smartLinkService.isSafeHttpUrl(smartLink.destinationUrl)) {
    return res.redirect(302, smartLink.destinationUrl);
  }

  const landingUrl = `${smartLinkService.buildLandingUrl(smartLink.shortSlug)}?tracked=1`;
  return res.redirect(302, landingUrl);
}

/**
 * GET /api/v1/public/smart-links/:slug (Public)
 * Returns strictly public-safe landing page data + a signed formToken for bot protection.
 */
async function getPublicLanding(req, res) {
  const resolved = await resolveActivePublicLink(req.params.slug);
  if (!resolved) {
    return res.status(404).json({ error: "Link not found or no longer active" });
  }

  const { smartLink, workspace, post, businessProfile } = resolved;
  const actions = smartLinkService.resolveActionLinks({ smartLink, businessProfile, post });
  const formToken = issueFormToken(smartLink.shortSlug);

  const safeWebsiteUrl = smartLinkService.isSafeHttpUrl(businessProfile?.websiteUrl)
    ? businessProfile.websiteUrl
    : "";
  const safeRedirectUrl =
    smartLink.mode === "redirect" && smartLinkService.isSafeHttpUrl(smartLink.destinationUrl)
      ? smartLink.destinationUrl
      : null;

  return res.json({
    slug: smartLink.shortSlug,
    mode: smartLink.mode || "form",
    ctaLabel: smartLink.ctaLabel || "",
    redirectUrl: safeRedirectUrl,
    formToken,
    business: {
      name: workspace.name,
      logoUrl: workspace.logoUrl || null,
      businessType: businessProfile?.businessType || "",
      offer: businessProfile?.offer || "",
      location: {
        city: businessProfile?.location?.city || "",
        region: businessProfile?.location?.region || "",
        country: businessProfile?.location?.country || "",
        serviceArea: businessProfile?.location?.serviceArea || "",
      },
      websiteUrl: safeWebsiteUrl,
    },
    post: {
      title: post.content?.title || "",
      body: post.content?.body || "",
      mediaUrls: post.content?.mediaUrls || [],
      channel: post.channel,
      publishedAt: post.publishedAt || null,
    },
    actions: {
      telegramUsername: actions.telegramUsername,
      telegramUrl: actions.telegramUrl,
      phone: actions.phone,
      callUrl: actions.callUrl,
    },
  });
}

/**
 * POST /api/v1/public/smart-links/:slug/click (Public)
 * Records a visit click when a visitor lands directly on /p/:slug without /l/:slug redirect.
 */
async function trackPublicClick(req, res) {
  const resolved = await resolveActivePublicLink(req.params.slug);
  if (!resolved) {
    return res.status(404).json({ error: "Link not found or no longer active" });
  }

  const updated = await smartLinkModel.incrementClick(resolved.smartLink.shortSlug);
  reconcileSmartLinkConversion(resolved.smartLink.postId).catch(() => {});

  return res.json({
    ok: true,
    clickCount: updated?.clickCount || (resolved.smartLink.clickCount || 0) + 1,
  });
}

/**
 * POST /api/v1/public/smart-links/:slug/submit (Public, untrusted input)
 * Validates, sanitizes, applies bot & duplicate guards, records an Inquiry,
 * increments formSubmissionCount, and feeds F06 actualScore reconciliation.
 */
async function submitPublicInquiry(req, res) {
  const resolved = await resolveActivePublicLink(req.params.slug);
  if (!resolved) {
    return res.status(404).json({ error: "Link not found or no longer active" });
  }

  const { smartLink, post } = resolved;
  const check = validatePublicSubmission(req.body, { shortSlug: smartLink.shortSlug });
  if (!check.ok) {
    return res.status(check.status || 400).json({
      error: check.error,
      code: check.code,
      ...(check.details ? { details: check.details } : {}),
    });
  }

  const { contactName, contactMethod, contactValue, message, type, value } = check.data;

  const duplicate = await inquiryModel.findRecentDuplicate({
    smartLinkId: smartLink.id,
    contactValue,
    message,
    since: new Date(Date.now() - DUPLICATE_WINDOW_MS),
  });
  if (duplicate) {
    return res.status(409).json({
      error: "We already received this submission a moment ago.",
      code: "DUPLICATE_SUBMISSION",
    });
  }

  const inquiry = await inquiryModel.create({
    workspaceId: smartLink.workspaceId,
    postId: post.id,
    smartLinkId: smartLink.id,
    sourceChannel: post.channel || "",
    contactName,
    contactMethod,
    contactValue,
    message,
    type,
    status: "new",
    value,
  });

  await smartLinkModel.incrementSubmission(smartLink.id);
  await reconcileSmartLinkConversion(post.id);

  return res.status(201).json({
    ok: true,
    inquiryId: inquiry.id,
    type: inquiry.type,
    message:
      inquiry.type === "order"
        ? "Thank you! Your order request has been sent to the business."
        : "Thank you! Your inquiry has been sent to the business.",
  });
}

/**
 * POST /api/v1/public/smart-links/:slug/action (Public)
 * Records a deduplicated click-to-Telegram or click-to-call conversion tap on the
 * SmartLink (`actionClickCount`) and reconciles F06 actualScore, without creating a
 * synthetic Inquiry row pointing back to the business's own contact details.
 */
async function trackPublicAction(req, res) {
  const resolved = await resolveActivePublicLink(req.params.slug);
  if (!resolved) {
    return res.status(404).json({ error: "Link not found or no longer active" });
  }

  const parsed = publicActionSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: "Action must be 'telegram' or 'call'", details: parsed.error.issues });
  }

  const { action } = parsed.data;
  const { smartLink, post, businessProfile } = resolved;
  const actions = smartLinkService.resolveActionLinks({ smartLink, businessProfile, post });

  const redirectUrl = action === "telegram" ? actions.telegramUrl : actions.callUrl;
  if (!redirectUrl) {
    return res.status(400).json({
      error:
        action === "telegram"
          ? "Telegram contact is not configured for this business."
          : "Phone contact is not configured for this business.",
      code: "ACTION_NOT_CONFIGURED",
    });
  }

  const dedupKey = actionVisitorKey(req, smartLink.shortSlug, action);
  if (isDuplicateActionTap(dedupKey)) {
    return res.status(200).json({
      ok: true,
      action,
      redirectUrl,
      deduplicated: true,
      actionClickCount: smartLink.actionClickCount || 0,
    });
  }

  const updated = await smartLinkModel.incrementActionClick(smartLink.id);
  await reconcileSmartLinkConversion(post.id);

  return res.status(201).json({
    ok: true,
    action,
    redirectUrl,
    deduplicated: false,
    actionClickCount: updated?.actionClickCount || (smartLink.actionClickCount || 0) + 1,
  });
}

/**
 * GET /api/v1/smart-links (Authenticated, inquiry.read)
 */
async function listSmartLinks(req, res) {
  const links = await smartLinkModel.findByWorkspaceId(req.workspaceId, { limit: Number(req.query.limit) || 100 });
  const postIds = [...new Set(links.map((l) => l.postId).filter(Boolean))];
  const [posts, inquiryCounts] = await Promise.all([
    postIds.length > 0
      ? postModel.Post.find({ _id: { $in: postIds }, workspaceId: req.workspaceId }, { content: 1, channel: 1, status: 1 }).lean()
      : [],
    inquiryModel.countByPostIds(postIds),
  ]);
  const postById = new Map(posts.map((p) => [p._id, p]));

  const items = links.map((link) => {
    const post = postById.get(link.postId);
    return {
      ...smartLinkService.serializeSmartLink(link),
      postTitle: post?.content?.title || "Untitled Post",
      postChannel: post?.channel || "",
      postStatus: post?.status || "deleted",
      inquiryCount: inquiryCounts.get(link.postId) || 0,
    };
  });

  return res.json({ items });
}

/**
 * GET /api/v1/posts/:id/smart-link (Authenticated, post.read)
 */
async function getForPost(req, res) {
  const post = await postModel.findById(req.params.id);
  if (!post || post.workspaceId !== req.workspaceId) {
    return res.status(404).json({ error: "Post not found" });
  }

  const [smartLink, businessProfile, inquiryCounts] = await Promise.all([
    smartLinkService.ensureForPost(post),
    businessProfileModel.findByWorkspaceId(req.workspaceId),
    inquiryModel.countByPostIds([post.id]),
  ]);

  const actions = smartLinkService.resolveActionLinks({ smartLink, businessProfile, post });

  return res.json({
    ...smartLink,
    inquiryCount: inquiryCounts.get(post.id) || 0,
    actions,
  });
}

/**
 * PUT /api/v1/posts/:id/smart-link (Authenticated, inquiry.manage)
 */
async function updateForPost(req, res) {
  const post = await postModel.findById(req.params.id);
  if (!post || post.workspaceId !== req.workspaceId) {
    return res.status(404).json({ error: "Post not found" });
  }

  const parsed = updateSmartLinkSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || "Validation failed", details: parsed.error.issues });
  }

  const existing = await smartLinkService.ensureForPost(post);
  const nextMode = parsed.data.mode ?? existing.mode ?? "form";
  const updates = {};

  if (parsed.data.mode !== undefined) updates.mode = parsed.data.mode;
  if (parsed.data.ctaLabel !== undefined) updates.ctaLabel = parsed.data.ctaLabel;
  if (parsed.data.enabled !== undefined) updates.enabled = parsed.data.enabled;

  if (parsed.data.actionTarget !== undefined) {
    const rawTarget = parsed.data.actionTarget;
    if (rawTarget && nextMode === "telegram") {
      const normalized = normalizeTelegramHandle(rawTarget);
      if (!/^[a-zA-Z0-9_]{5,32}$/.test(normalized)) {
        return res.status(400).json({
          error: "Telegram username must be 5–32 letters, numbers, or underscores",
        });
      }
      updates.actionTarget = normalized;
    } else if (rawTarget && nextMode === "call") {
      if (!smartLinkService.sanitizePhoneForTel(rawTarget)) {
        return res.status(400).json({ error: "Enter a valid phone number for click-to-call" });
      }
      updates.actionTarget = rawTarget;
    } else {
      updates.actionTarget = rawTarget;
    }
  }

  if (parsed.data.destinationUrl !== undefined) {
    const rawUrl = parsed.data.destinationUrl;
    if (rawUrl) {
      if (!smartLinkService.isSafeHttpUrl(rawUrl)) {
        return res.status(400).json({ error: "Destination URL must start with http:// or https://" });
      }
      updates.destinationUrl = rawUrl;
    } else {
      updates.destinationUrl = smartLinkService.buildLandingUrl(existing.shortSlug);
    }
  } else if (nextMode === "redirect") {
    const currentDest = existing.destinationUrl || "";
    const landingUrl = smartLinkService.buildLandingUrl(existing.shortSlug);
    if (!currentDest || currentDest === landingUrl) {
      const bp = await businessProfileModel.findByWorkspaceId(req.workspaceId);
      if (bp?.websiteUrl && smartLinkService.isSafeHttpUrl(bp.websiteUrl)) {
        updates.destinationUrl = bp.websiteUrl;
      }
    }
  }

  const updated = await smartLinkModel.updateById(existing.id, updates);
  const businessProfile = await businessProfileModel.findByWorkspaceId(req.workspaceId);
  const serialized = smartLinkService.serializeSmartLink(updated);
  const actions = smartLinkService.resolveActionLinks({ smartLink: serialized, businessProfile, post });

  return res.json({
    ...serialized,
    actions,
  });
}

module.exports = {
  redirectShortLink,
  getPublicLanding,
  trackPublicClick,
  submitPublicInquiry,
  trackPublicAction,
  listSmartLinks,
  getForPost,
  updateForPost,
  clearActionDedupCache,
};
