const crypto = require("crypto");
const mongoose = require("mongoose");
const logger = require("../../config/logger");
const postModel = require("../../models/post.model");
const postMetricsModel = require("../../models/postMetrics.model");
const smartLinkModel = require("../../models/smartLink.model");
const businessProfileModel = require("../../models/businessProfile.model");
const predictionRecordModel = require("../../models/predictionRecord.model");
const { getPredictionAdapter } = require("./predictionAdapterRegistry");
const { computeActualEngagementScore } = require("./engagementScore");
const { normalizeChannel, normalizeChannelFilter } = require("./channelNormalizer");
const performanceFeedbackService = require("../performanceFeedback.service");
const {
  predictEngagementLocally,
  computeMetricsForRecords,
} = require("./localFallbackPredictor");

const MIN_LIVE_HISTORY_PREFERRED = 8;

/**
 * Replaces multi-MB inline base64 data: URLs (e.g. from F18 AI image generation
 * or direct uploads) with lightweight type tokens so F06 feature extraction
 * preserves media count & image/video classification without payload bloat.
 */
function sanitizeMediaUrlsForPrediction(mediaUrls) {
  if (!Array.isArray(mediaUrls)) return [];
  return mediaUrls
    .filter(Boolean)
    .map((url) => {
      const s = String(url).trim();
      if (s.toLowerCase().startsWith("data:video/")) return "data:video/inline";
      if (s.toLowerCase().startsWith("data:image/")) return "data:image/inline";
      if (s.toLowerCase().startsWith("data:")) return "data:media/inline";
      return s;
    });
}

function stableStringify(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
}

/**
 * Computes a deterministic SHA-256 hash over all draft inputs that affect a
 * prediction (normalized channel, copy, sanitized media, hashtags, GBP format/CTA,
 * and scheduled time) so forecast reuse never misses same-length edits, media
 * changes, or schedule updates.
 */
function computePredictionInputHash({
  channel,
  body = "",
  mediaUrls = [],
  hashtags = [],
  gbpOptions = null,
  scheduledAt = null,
} = {}) {
  const normalizedTags = Array.isArray(hashtags)
    ? [...new Set(hashtags.map((t) => String(t || "").trim().replace(/^#/, "").toLowerCase()).filter(Boolean))].sort()
    : [];
  const scheduledIso = scheduledAt ? new Date(scheduledAt).toISOString() : null;
  const canonical = stableStringify({
    channel: normalizeChannel(channel),
    body: String(body || "").trim(),
    mediaUrls: sanitizeMediaUrlsForPrediction(mediaUrls),
    hashtags: normalizedTags,
    gbpOptions: gbpOptions || null,
    scheduledAt: scheduledIso,
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

/**
 * Loads the most recent workspace-scoped published posts (up to `limit`) with
 * their latest PostMetrics and optional SmartLink conversion stats, strictly
 * before `beforeDate` to prevent temporal leakage, returned in chronological
 * ascending order.
 */
async function loadWorkspaceHistory(
  workspaceId,
  { channel = null, beforeDate = null, excludePostId = null, includeSimulated = undefined, limit = 200 } = {}
) {
  const query = { workspaceId, status: "published" };
  if (excludePostId) {
    query._id = { $ne: excludePostId };
  }
  if (beforeDate) {
    query.publishedAt = { $lt: new Date(beforeDate) };
  }

  // Sort newest first BEFORE applying limit so workspaces with > limit posts
  // always train on their most recent history, then re-sort chronologically below.
  const posts = await postModel.Post.find(query)
    .sort({ publishedAt: -1, createdAt: -1 })
    .limit(limit)
    .lean();

  if (!posts || posts.length === 0) {
    return { history: [], usesSimulatedHistory: false, liveCount: 0, simulatedCount: 0 };
  }

  const postIds = posts.map((p) => p._id);
  const [allMetrics, allLinks] = await Promise.all([
    postMetricsModel.PostMetrics.find({ postId: { $in: postIds } })
      .sort({ captureTime: -1 })
      .lean(),
    smartLinkModel.SmartLink.find({ postId: { $in: postIds } }).lean().catch(() => []),
  ]);

  const latestMetricByPostId = new Map();
  for (const m of allMetrics) {
    if (!latestMetricByPostId.has(m.postId)) {
      latestMetricByPostId.set(m.postId, m);
    }
  }

  const linksByPostId = new Map();
  for (const link of allLinks || []) {
    const prev = linksByPostId.get(link.postId) || {
      clickCount: 0,
      formSubmissionCount: 0,
      actionClickCount: 0,
    };
    linksByPostId.set(link.postId, {
      clickCount: prev.clickCount + (Number(link.clickCount) || 0),
      formSubmissionCount: prev.formSubmissionCount + (Number(link.formSubmissionCount) || 0),
      actionClickCount: prev.actionClickCount + (Number(link.actionClickCount) || 0),
    });
  }

  const liveEntries = [];
  const simulatedEntries = [];

  for (const post of posts) {
    const metric = latestMetricByPostId.get(post._id);
    if (!metric) continue;

    const publishedAt = post.publishedAt || post.updatedAt || post.createdAt;
    if (!publishedAt) continue;
    if (beforeDate && new Date(publishedAt).getTime() >= new Date(beforeDate).getTime()) {
      continue;
    }

    const smartLinkStats = linksByPostId.get(post._id) || null;
    const actualScore = computeActualEngagementScore(metric, { smartLinkStats });

    const entry = {
      id: post._id,
      postId: post._id,
      channel: normalizeChannel(post.channel),
      body: post.content?.body || "",
      mediaUrls: sanitizeMediaUrlsForPrediction(post.content?.mediaUrls),
      hashtags: post.content?.hashtags || [],
      origin: post.origin || "manual",
      aiMetadata: {
        gbpOptions: post.aiMetadata?.gbpOptions || null,
        guardrails: post.aiMetadata?.guardrails
          ? { tone: post.aiMetadata.guardrails.tone }
          : null,
      },
      publishedAt: new Date(publishedAt).toISOString(),
      simulated: Boolean(metric.simulated || post.publishSimulated),
      metrics: {
        reach: Number(metric.reach) || 0,
        likes: Number(metric.likes) || 0,
        comments: Number(metric.comments) || 0,
        shares: Number(metric.shares) || 0,
        clicks: Math.max(Number(metric.clicks) || 0, smartLinkStats?.clickCount || 0),
        formSubmissions: smartLinkStats?.formSubmissionCount || 0,
        actionClicks: smartLinkStats?.actionClickCount || 0,
      },
      actualScore,
    };

    if (entry.simulated) {
      simulatedEntries.push(entry);
    } else {
      liveEntries.push(entry);
    }
  }

  let chosen;
  let usesSimulatedHistory = false;

  if (includeSimulated === false) {
    chosen = liveEntries;
  } else if (includeSimulated === true) {
    chosen = [...liveEntries, ...simulatedEntries];
    usesSimulatedHistory = simulatedEntries.length > 0;
  } else if (liveEntries.length >= MIN_LIVE_HISTORY_PREFERRED) {
    chosen = liveEntries;
  } else {
    chosen = [...liveEntries, ...simulatedEntries];
    usesSimulatedHistory = simulatedEntries.length > 0;
  }

  chosen.sort((a, b) => new Date(a.publishedAt).getTime() - new Date(b.publishedAt).getTime());

  const normalizedFilterChannel = normalizeChannelFilter(channel);
  const filteredChannelCount = normalizedFilterChannel
    ? chosen.filter((h) => normalizeChannel(h.channel) === normalizedFilterChannel).length
    : chosen.length;

  return {
    history: chosen,
    usesSimulatedHistory,
    liveCount: liveEntries.length,
    simulatedCount: simulatedEntries.length,
    channelHistoryCount: filteredChannelCount,
  };
}

/**
 * Scores a draft or existing post, returning predicted engagement, format and
 * time-slot recommendations, and persisting a PredictionRecord when `postId` is provided.
 */
async function scoreDraft({
  workspaceId,
  postId = null,
  draft = {},
  channel = null,
  scheduledAt = null,
  timezone = "UTC",
  referenceTime = null,
  persist = true,
  includeSimulated = undefined,
  includeRecommendations = true,
  modelVersion = null,
} = {}) {
  let linkedPost = null;
  if (postId) {
    linkedPost = await postModel.findById(postId);
    if (!linkedPost || linkedPost.workspaceId !== workspaceId) {
      const err = new Error("Post not found");
      err.status = 404;
      throw err;
    }
  }

  const effectiveChannel = normalizeChannel(channel || draft.channel || linkedPost?.channel || "instagram");
  const effectiveScheduledAt =
    scheduledAt !== undefined
      ? scheduledAt
      : draft.scheduledAt || linkedPost?.scheduledAt || null;

  const effectiveDraft = {
    channel: effectiveChannel,
    body: draft.body !== undefined ? draft.body : linkedPost?.content?.body || "",
    mediaUrls: sanitizeMediaUrlsForPrediction(
      draft.mediaUrls !== undefined ? draft.mediaUrls : linkedPost?.content?.mediaUrls || []
    ),
    hashtags: draft.hashtags !== undefined ? draft.hashtags : linkedPost?.content?.hashtags || [],
    origin: draft.origin || linkedPost?.origin || "manual",
    gbpOptions:
      draft.gbpOptions ||
      draft.aiMetadata?.gbpOptions ||
      linkedPost?.aiMetadata?.gbpOptions ||
      null,
    aiMetadata: {
      ...(linkedPost?.aiMetadata || {}),
      ...(draft.aiMetadata || {}),
    },
  };

  const hasText = Boolean(String(effectiveDraft.body || "").trim());
  const hasMedia = Array.isArray(effectiveDraft.mediaUrls) && effectiveDraft.mediaUrls.length > 0;
  if (!hasText && !hasMedia) {
    const err = new Error("Draft body or mediaUrls is required for engagement prediction");
    err.status = 400;
    throw err;
  }

  // For unpublished drafts, never let a stale past `scheduledAt` truncate history
  // or shift recommended time slots into the past: use max(now, scheduledAt) for
  // history cutoff, and let slot recommendation anchor at `now` unless an explicit
  // referenceTime (or publishedAt) is provided.
  const now = new Date();
  const explicitRef = referenceTime ? new Date(referenceTime) : null;
  const parsedScheduled = effectiveScheduledAt ? new Date(effectiveScheduledAt) : null;
  const hasExplicitRef = explicitRef && !Number.isNaN(explicitRef.getTime());
  const hasValidScheduled = parsedScheduled && !Number.isNaN(parsedScheduled.getTime());

  let historyCutoff;
  let explicitPayloadReferenceTime = null;
  if (linkedPost?.publishedAt) {
    historyCutoff = new Date(linkedPost.publishedAt);
    explicitPayloadReferenceTime = historyCutoff.toISOString();
  } else if (hasExplicitRef) {
    historyCutoff = explicitRef;
    explicitPayloadReferenceTime = historyCutoff.toISOString();
  } else {
    historyCutoff = hasValidScheduled && parsedScheduled.getTime() > now.getTime() ? parsedScheduled : now;
  }

  const [historyResult, profile] = await Promise.all([
    loadWorkspaceHistory(workspaceId, {
      channel: effectiveChannel,
      beforeDate: historyCutoff,
      excludePostId: linkedPost?.id || null,
      includeSimulated,
    }),
    businessProfileModel.findByWorkspaceId(workspaceId).catch(() => null),
  ]);

  const payload = {
    draft: effectiveDraft,
    channel: effectiveChannel,
    scheduledAt: hasValidScheduled ? parsedScheduled.toISOString() : null,
    timezone: timezone || "UTC",
    ...(explicitPayloadReferenceTime ? { referenceTime: explicitPayloadReferenceTime } : {}),
    history: historyResult.history,
    includeRecommendations,
    ...(modelVersion ? { modelVersion } : {}),
    businessProfile: profile
      ? {
          businessType: profile.businessType,
          tone: profile.tone,
          goals: profile.goals,
        }
      : null,
  };

  let prediction = null;
  let source = "ai-service";
  try {
    prediction = await getPredictionAdapter().predictEngagement(payload);
  } catch (err) {
    logger.warn({ err: err.message, workspaceId }, "Prediction adapter error, falling back locally");
    prediction = null;
  }

  if (!prediction || typeof prediction.predictedScore !== "number") {
    prediction = predictEngagementLocally(payload);
    source = "local-fallback";
  }

  const inputHash = computePredictionInputHash({
    channel: effectiveChannel,
    body: effectiveDraft.body,
    mediaUrls: effectiveDraft.mediaUrls,
    hashtags: effectiveDraft.hashtags,
    gbpOptions: effectiveDraft.gbpOptions,
    scheduledAt: hasValidScheduled ? parsedScheduled : null,
  });

  // Calibrate per modelVersion against rawPredictedScore so calibration never
  // corrects its own corrections or mixes Python & local-fallback biases (#22).
  const calibration = await performanceFeedbackService
    .getPredictionCalibration(workspaceId, {
      channel: effectiveChannel,
      modelVersion: prediction.modelVersion,
    })
    .catch(() => ({ evaluatedCount: 0, meanResidual: 0, meanAbsError: 0, biasApplied: 0 }));

  const calibratedScore =
    calibration && calibration.evaluatedCount > 0 && calibration.biasApplied !== 0
      ? Math.max(0, Math.round((prediction.predictedScore + calibration.biasApplied) * 100) / 100)
      : prediction.predictedScore;

  const enriched = {
    ...prediction,
    predictedScore: calibratedScore,
    rawPredictedScore: prediction.predictedScore,
    calibration,
    channel: normalizeChannel(prediction.channel || effectiveChannel),
    source,
    usesSimulatedHistory: historyResult.usesSimulatedHistory,
    liveHistoryCount: historyResult.liveCount,
    simulatedHistoryCount: historyResult.simulatedCount,
    postId: linkedPost?.id || null,
    predictionId: null,
    inputHash,
  };

  if (linkedPost && persist !== false) {
    const saved = await predictionRecordModel.upsertForPostAndModelVersion(
      linkedPost.id,
      enriched.modelVersion,
      {
        workspaceId,
        postId: linkedPost.id,
        channel: enriched.channel,
        modelVersion: enriched.modelVersion,
        inputHash,
        predictedScore: enriched.predictedScore,
        rawPredictedScore: enriched.rawPredictedScore,
        normalizedScore: enriched.normalizedScore ?? null,
        baselineScore: enriched.baselineScore ?? null,
        expectedLiftPct: enriched.expectedLiftPct ?? null,
        confidence: enriched.confidence || "low",
        coldStart: Boolean(enriched.coldStart),
        usesSimulatedHistory: Boolean(enriched.usesSimulatedHistory),
        recommendedFormat: enriched.recommendedFormat || null,
        recommendedTimeSlots: enriched.recommendedTimeSlots || [],
        drivers: enriched.drivers || [],
        source,
        featureSnapshot: enriched.featureSnapshot || {},
      }
    );
    enriched.predictionId = saved.id;
    enriched.recordedAt = saved.updatedAt || saved.createdAt;
  }

  return enriched;
}

/**
 * Automatically captures a PredictionRecord on submit/publish when no matching
 * prediction exists for the post's current content, media, format, channel, and schedule.
 */
async function capturePredictionForPost(post, { workspaceId, timezone = "UTC" } = {}) {
  if (!post || !post.id) return null;
  if (mongoose.connection.readyState !== 1) return null;

  const body = String(post.content?.body || "").trim();
  const mediaUrls = post.content?.mediaUrls || [];
  if (!body && mediaUrls.length === 0) return null;

  const normalizedChannel = normalizeChannel(post.channel);
  const currentHash = computePredictionInputHash({
    channel: normalizedChannel,
    body,
    mediaUrls,
    hashtags: post.content?.hashtags || [],
    gbpOptions: post.aiMetadata?.gbpOptions || null,
    scheduledAt: post.scheduledAt || null,
  });

  try {
    const existing = await predictionRecordModel.getLatestByPostId(post.id);
    if (
      existing &&
      existing.inputHash &&
      existing.inputHash === currentHash &&
      normalizeChannel(existing.channel) === normalizedChannel
    ) {
      return existing;
    }

    return await scoreDraft({
      workspaceId: workspaceId || post.workspaceId,
      postId: post.id,
      channel: normalizedChannel,
      scheduledAt: post.scheduledAt || null,
      timezone,
      persist: true,
      includeRecommendations: true,
    });
  } catch (err) {
    if (mongoose.connection.readyState === 1) {
      logger.warn({ postId: post.id, err: err.message }, "Non-blocking F06 auto-capture skipped");
    }
    return null;
  }
}

/**
 * Fires prediction capture strictly in the background without blocking submit
 * or publish HTTP handlers / job enqueueing.
 */
function scheduleBackgroundPredictionCapture(post, opts = {}) {
  if (!post || !post.id) return;
  void capturePredictionForPost(post, opts).catch((err) => {
    if (mongoose.connection.readyState === 1) {
      logger.warn({ postId: post.id, err: err.message }, "Background F06 prediction capture failed");
    }
  });
}

/**
 * Computes workspace accuracy metrics across evaluated PredictionRecords,
 * broken down by modelVersion for fair model comparison.
 */
async function getWorkspaceAccuracy(workspaceId, { channel, modelVersion } = {}) {
  const normalizedChannel = normalizeChannelFilter(channel);
  const allRecords = await predictionRecordModel.findByWorkspaceId(workspaceId, {
    limit: 500,
    channel: normalizedChannel,
    modelVersion,
  });

  const evaluated = allRecords.filter(
    (r) => typeof r.actualScore === "number" && typeof r.predictedScore === "number"
  );

  const byVersionMap = new Map();
  for (const rec of allRecords) {
    const ver = rec.modelVersion || "unknown";
    if (!byVersionMap.has(ver)) byVersionMap.set(ver, []);
    byVersionMap.get(ver).push(rec);
  }

  const byModelVersion = [...byVersionMap.entries()].map(([ver, recs]) => ({
    modelVersion: ver,
    totalPredictions: recs.length,
    ...computeMetricsForRecords(recs),
  }));

  return {
    totalPredictions: allRecords.length,
    evaluatedPredictions: evaluated.length,
    overall: computeMetricsForRecords(evaluated),
    byModelVersion,
  };
}

/**
 * Runs a chronological train/test split and timing evaluation over workspace history.
 */
async function evaluateWorkspaceHistory(
  workspaceId,
  { channel = null, includeSimulated = undefined, trainRatio = 0.7, timezone = "UTC", modelVersion = null } = {}
) {
  const normalizedChannel = normalizeChannelFilter(channel);
  const { history, usesSimulatedHistory, liveCount, simulatedCount } = await loadWorkspaceHistory(
    workspaceId,
    { channel: normalizedChannel, includeSimulated, limit: 300 }
  );

  const filtered = normalizedChannel
    ? history.filter((h) => normalizeChannel(h.channel) === normalizedChannel)
    : history;

  let report = null;
  try {
    report = await getPredictionAdapter().evaluateHistory({
      history: filtered,
      channel: normalizedChannel,
      trainRatio,
      timezone,
      ...(modelVersion ? { modelVersion } : {}),
    });
  } catch (err) {
    logger.warn({ err: err.message, workspaceId }, "AI service evaluateHistory unavailable");
  }

  return {
    workspaceId,
    usesSimulatedHistory,
    liveHistoryCount: liveCount,
    simulatedHistoryCount: simulatedCount,
    sampleCount: filtered.length,
    report,
    storedRecordsAccuracy: await getWorkspaceAccuracy(workspaceId, {
      channel: normalizedChannel,
      modelVersion,
    }),
  };
}

module.exports = {
  sanitizeMediaUrlsForPrediction,
  computePredictionInputHash,
  loadWorkspaceHistory,
  scoreDraft,
  capturePredictionForPost,
  scheduleBackgroundPredictionCapture,
  getWorkspaceAccuracy,
  evaluateWorkspaceHistory,
};
