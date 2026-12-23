const crypto = require("crypto");
const { z } = require("zod");
const businessProfileModel = require("../models/businessProfile.model");
const feedbackComparisonModel = require("../models/feedbackComparison.model");
const postModel = require("../models/post.model");
const postMetricsModel = require("../models/postMetrics.model");
const performanceFeedbackService = require("../services/performanceFeedback.service");
const contentAdaptationService = require("../services/contentAdaptation.service");
const predictionService = require("../services/prediction/predictionService");
const { computeActualEngagementScore } = require("../services/prediction/engagementScore");
const { normalizeChannel } = require("../services/prediction/channelNormalizer");

const compareSchema = z.object({
  topic: z.string().trim().min(1, "Topic is required").max(2000),
  channel: z.string().trim().min(1).max(32).optional().default("instagram"),
  tone: z.string().trim().max(60).optional(),
  modelProvider: z.string().optional().nullable(),
  includeSimulated: z.boolean().optional(),
});

const voteSchema = z.object({
  winner: z.enum(["A", "B", "tie"]),
  notes: z.string().trim().max(500).optional().default(""),
  linkedBaselinePostId: z.string().optional().nullable(),
  linkedLoopPostId: z.string().optional().nullable(),
});

function sanitizeDraftSnapshot(draft, revealed) {
  if (!draft) return draft;
  if (revealed) return draft;
  return {
    title: draft.title || "",
    body: draft.body || "",
    hashtags: Array.isArray(draft.hashtags) ? draft.hashtags : [],
  };
}

function sanitizeBlindComparison(doc) {
  if (!doc) return null;
  const revealed = Boolean(doc.revealed);
  const base = {
    id: doc.id || doc._id,
    topic: doc.topic,
    channel: doc.channel,
    tone: doc.tone,
    draftA: sanitizeDraftSnapshot(doc.draftA, revealed),
    draftB: sanitizeDraftSnapshot(doc.draftB, revealed),
    winner: doc.winner,
    revealed,
    votedAt: doc.votedAt || null,
    performanceContextSnapshot: doc.performanceContextSnapshot,
    createdAt: doc.createdAt,
  };
  if (revealed) {
    return {
      ...base,
      blindMapping: doc.blindMapping,
      winnerStrategy: doc.winnerStrategy,
      notes: doc.notes || "",
      linkedBaselinePostId: doc.linkedBaselinePostId || null,
      linkedLoopPostId: doc.linkedLoopPostId || null,
    };
  }
  return base;
}

async function computeAggregateComparisonStats(workspaceId, comparisons) {
  const revealed = comparisons.filter((c) => c.revealed);
  let loopWins = 0;
  let baselineWins = 0;
  let ties = 0;
  let totalScoreDelta = 0;

  for (const c of revealed) {
    if (c.winnerStrategy === "loop_informed") loopWins += 1;
    else if (c.winnerStrategy === "baseline") baselineWins += 1;
    else if (c.winnerStrategy === "tie") ties += 1;

    const loopDraft = c.blindMapping?.A === "loop_informed" ? c.draftA : c.draftB;
    const baseDraft = c.blindMapping?.A === "baseline" ? c.draftA : c.draftB;
    totalScoreDelta += (Number(loopDraft?.predictedScore) || 0) - (Number(baseDraft?.predictedScore) || 0);
  }

  // Live post engagement comparison where linked published posts exist
  const linkedIds = [
    ...new Set(
      revealed
        .flatMap((c) => [c.linkedBaselinePostId, c.linkedLoopPostId])
        .filter(Boolean)
    ),
  ];
  let liveComparison = { pairsEvaluated: 0, avgBaselineActual: 0, avgLoopActual: 0 };
  if (linkedIds.length > 0) {
    const [posts, metrics] = await Promise.all([
      postModel.Post.find({ _id: { $in: linkedIds }, workspaceId }).lean(),
      postMetricsModel.PostMetrics.find({ postId: { $in: linkedIds } }).sort({ captureTime: -1 }).lean(),
    ]);
    const validIds = new Set(posts.map((p) => p._id));
    const latestByPost = new Map();
    for (const m of metrics) {
      if (validIds.has(m.postId) && !latestByPost.has(m.postId)) {
        latestByPost.set(m.postId, computeActualEngagementScore(m));
      }
    }
    let pairs = 0;
    let sumBase = 0;
    let sumLoop = 0;
    for (const c of revealed) {
      if (c.linkedBaselinePostId && c.linkedLoopPostId) {
        const b = latestByPost.get(c.linkedBaselinePostId);
        const l = latestByPost.get(c.linkedLoopPostId);
        if (typeof b === "number" && typeof l === "number") {
          pairs += 1;
          sumBase += b;
          sumLoop += l;
        }
      }
    }
    if (pairs > 0) {
      liveComparison = {
        pairsEvaluated: pairs,
        avgBaselineActual: Math.round((sumBase / pairs) * 100) / 100,
        avgLoopActual: Math.round((sumLoop / pairs) * 100) / 100,
      };
    }
  }

  const decided = loopWins + baselineWins;
  return {
    totalComparisons: comparisons.length,
    totalVoted: revealed.length,
    loopWins,
    baselineWins,
    ties,
    loopWinRatePct: decided > 0 ? Math.round((loopWins / decided) * 1000) / 10 : 0,
    avgPredictedScoreLift:
      revealed.length > 0 ? Math.round((totalScoreDelta / revealed.length) * 100) / 100 : 0,
    liveComparison,
  };
}

/**
 * GET /api/v1/feedback/summary
 * Returns workspace top/bottom performers, winning patterns, prediction calibration,
 * and blind comparison evaluation stats (#22).
 */
async function getSummary(req, res) {
  const { channel, includeSimulated } = req.query;
  const simFlag =
    includeSimulated === "true" ? true : includeSimulated === "false" ? false : undefined;

  const [performanceContext, calibration, comparisons] = await Promise.all([
    performanceFeedbackService.buildPerformanceContext(req.workspaceId, {
      channel: channel || null,
      includeSimulated: simFlag,
    }),
    performanceFeedbackService.getPredictionCalibration(req.workspaceId, {
      channel: channel || null,
    }),
    feedbackComparisonModel.findByWorkspaceId(req.workspaceId, { limit: 100 }),
  ]);

  const evaluationStats = await computeAggregateComparisonStats(req.workspaceId, comparisons);

  return res.json({
    performanceContext,
    calibration,
    evaluationStats,
  });
}

/**
 * POST /api/v1/feedback/compare
 * Generates a blind side-by-side pair: one baseline draft (no performance context)
 * and one loop-informed draft (with workspace top/bottom performer context),
 * scores both with F06, and randomizes A/B order (#22).
 */
async function createComparison(req, res) {
  const parsed = compareSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", details: parsed.error.issues });
  }

  const { topic, channel, tone, modelProvider, includeSimulated } = parsed.data;
  const targetChannel = normalizeChannel(channel);

  const perfContext = await performanceFeedbackService.buildPerformanceContext(req.workspaceId, {
    channel: targetChannel,
    includeSimulated,
  });
  if (!perfContext.hasData) {
    return res.status(400).json({
      error: "Not enough published posts with metrics yet to compare loop-informed vs. baseline drafts.",
    });
  }

  const profile = await businessProfileModel.findByWorkspaceId(req.workspaceId);
  const effectiveTone = tone || profile?.tone?.[0] || "casual";

  const [baselineRes, loopRes] = await Promise.all([
    contentAdaptationService.adaptIdeaToChannels({
      idea: topic,
      channels: [targetChannel],
      tone: effectiveTone,
      businessProfile: profile,
      workspaceId: req.workspaceId,
      modelProvider,
      usePerformanceFeedback: false,
    }),
    contentAdaptationService.adaptIdeaToChannels({
      idea: topic,
      channels: [targetChannel],
      tone: effectiveTone,
      businessProfile: profile,
      workspaceId: req.workspaceId,
      modelProvider,
      usePerformanceFeedback: true,
    }),
  ]);

  const baselineVariant = baselineRes.variants?.[0] || {};
  const loopVariant = loopRes.variants?.[0] || {};

  const [basePred, loopPred] = await Promise.all([
    predictionService.scoreDraft({
      workspaceId: req.workspaceId,
      draft: {
        channel: targetChannel,
        body: baselineVariant.content?.body || topic,
        hashtags: baselineVariant.content?.hashtags || [],
      },
      channel: targetChannel,
      persist: false,
      includeSimulated,
      includeRecommendations: false,
    }),
    predictionService.scoreDraft({
      workspaceId: req.workspaceId,
      draft: {
        channel: targetChannel,
        body: loopVariant.content?.body || topic,
        hashtags: loopVariant.content?.hashtags || [],
      },
      channel: targetChannel,
      persist: false,
      includeSimulated,
      includeRecommendations: false,
    }),
  ]);

  const baselineDraft = {
    title: baselineVariant.content?.title || "",
    body: baselineVariant.content?.body || "",
    hashtags: baselineVariant.content?.hashtags || [],
    predictedScore: basePred.predictedScore,
    normalizedScore: basePred.normalizedScore,
    modelVersion: basePred.modelVersion,
    provider: baselineRes.provider || "template",
  };
  const loopDraft = {
    title: loopVariant.content?.title || "",
    body: loopVariant.content?.body || "",
    hashtags: loopVariant.content?.hashtags || [],
    predictedScore: loopPred.predictedScore,
    normalizedScore: loopPred.normalizedScore,
    modelVersion: loopPred.modelVersion,
    provider: loopRes.provider || "template",
  };

  const loopIsA = crypto.randomInt(0, 2) === 0;
  const blindMapping = loopIsA
    ? { A: "loop_informed", B: "baseline" }
    : { A: "baseline", B: "loop_informed" };

  const created = await feedbackComparisonModel.create({
    workspaceId: req.workspaceId,
    userId: req.user.id,
    topic,
    channel: targetChannel,
    tone: effectiveTone,
    blindMapping,
    draftA: loopIsA ? loopDraft : baselineDraft,
    draftB: loopIsA ? baselineDraft : loopDraft,
    performanceContextSnapshot: {
      sampleCount: perfContext.sampleCount || 0,
      avgScore: perfContext.avgScore || 0,
      topScore: perfContext.topPerformers?.[0]?.actualScore || 0,
      bottomScore:
        perfContext.bottomPerformers?.[perfContext.bottomPerformers.length - 1]?.actualScore || 0,
      usesSimulatedHistory: Boolean(perfContext.usesSimulatedHistory),
    },
  });

  return res.status(201).json({ comparison: sanitizeBlindComparison(created) });
}

/**
 * POST /api/v1/feedback/compare/:id/vote
 * Records the blind evaluator's choice and reveals which draft was loop-informed vs baseline (#22).
 */
async function voteComparison(req, res) {
  const parsed = voteSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", details: parsed.error.issues });
  }

  const existing = await feedbackComparisonModel.findByIdForWorkspace(
    req.params.id,
    req.workspaceId
  );
  if (!existing) {
    return res.status(404).json({ error: "Comparison not found" });
  }
  if (existing.revealed) {
    return res.status(409).json({ error: "This comparison has already been voted on and revealed." });
  }

  const { winner, notes, linkedBaselinePostId, linkedLoopPostId } = parsed.data;
  const winnerStrategy =
    winner === "tie"
      ? "tie"
      : winner === "A"
      ? existing.blindMapping.A
      : existing.blindMapping.B;

  const updated = await feedbackComparisonModel.voteIfUnrevealed(existing.id, req.workspaceId, {
    winner,
    winnerStrategy,
    notes,
    revealed: true,
    votedAt: new Date(),
    ...(linkedBaselinePostId ? { linkedBaselinePostId } : {}),
    ...(linkedLoopPostId ? { linkedLoopPostId } : {}),
  });
  if (!updated) {
    return res.status(409).json({ error: "This comparison has already been voted on and revealed." });
  }

  const all = await feedbackComparisonModel.findByWorkspaceId(req.workspaceId, { limit: 100 });
  const evaluationStats = await computeAggregateComparisonStats(req.workspaceId, all);

  return res.json({
    comparison: sanitizeBlindComparison(updated),
    evaluationStats,
  });
}

/**
 * GET /api/v1/feedback/comparisons
 */
async function listComparisons(req, res) {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const items = await feedbackComparisonModel.findByWorkspaceId(req.workspaceId, { limit });
  const evaluationStats = await computeAggregateComparisonStats(req.workspaceId, items);

  return res.json({
    items: items.map(sanitizeBlindComparison),
    evaluationStats,
  });
}

module.exports = {
  getSummary,
  createComparison,
  voteComparison,
  listComparisons,
};
