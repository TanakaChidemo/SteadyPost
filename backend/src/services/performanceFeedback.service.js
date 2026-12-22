const postModel = require("../models/post.model");
const postMetricsModel = require("../models/postMetrics.model");
const smartLinkModel = require("../models/smartLink.model");
const predictionRecordModel = require("../models/predictionRecord.model");
const { computeActualEngagementScore } = require("./prediction/engagementScore");
const { normalizeChannel, normalizeChannelFilter } = require("./prediction/channelNormalizer");

const MIN_LIVE_HISTORY_PREFERRED = 8;
const DEFAULT_TOP_K = 3;
const DEFAULT_BOTTOM_K = 3;

function summarizePostText(body, maxLen = 180) {
  const clean = String(body || "").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 3).trimEnd()}...`;
}

function countWords(text) {
  const clean = String(text || "").trim();
  if (!clean) return 0;
  return clean.split(/\s+/).length;
}

function hasQuestionOrCta(text) {
  const lower = String(text || "").toLowerCase();
  return (
    lower.includes("?") ||
    /\b(comment|share|save|book|visit|try|join|tell us|let us know|dm|click|tap|reply)\b/.test(lower)
  );
}

function extractPatterns(topPerformers, bottomPerformers) {
  if (topPerformers.length === 0) {
    return {
      avgTopWords: 0,
      avgBottomWords: 0,
      avgTopHashtags: 0,
      avgBottomHashtags: 0,
      topQuestionRate: 0,
      topMediaRate: 0,
      winningChannels: [],
      recommendations: [],
    };
  }

  const avg = (arr, fn) =>
    arr.length ? Math.round((arr.reduce((sum, x) => sum + fn(x), 0) / arr.length) * 10) / 10 : 0;

  const avgTopWords = avg(topPerformers, (p) => countWords(p.body));
  const avgBottomWords = avg(bottomPerformers, (p) => countWords(p.body));
  const avgTopHashtags = avg(topPerformers, (p) => (Array.isArray(p.hashtags) ? p.hashtags.length : 0));
  const avgBottomHashtags = avg(bottomPerformers, (p) => (Array.isArray(p.hashtags) ? p.hashtags.length : 0));
  const topQuestionRate = avg(topPerformers, (p) => (hasQuestionOrCta(p.body) ? 1 : 0));
  const topMediaRate = avg(topPerformers, (p) => (p.mediaCount > 0 ? 1 : 0));

  const channelScores = new Map();
  for (const p of topPerformers) {
    const cur = channelScores.get(p.channel) || { total: 0, count: 0 };
    channelScores.set(p.channel, { total: cur.total + p.actualScore, count: cur.count + 1 });
  }
  const winningChannels = [...channelScores.entries()]
    .map(([ch, s]) => ({ channel: ch, avgScore: Math.round((s.total / s.count) * 10) / 10 }))
    .sort((a, b) => b.avgScore - a.avgScore)
    .map((c) => c.channel);

  const recommendations = [];
  if (avgTopWords > 0) {
    recommendations.push(`Target ~${Math.round(avgTopWords)} words (top performers averaged ${avgTopWords} words).`);
  }
  if (topQuestionRate >= 0.5) {
    recommendations.push("Include a direct question or clear call-to-action to invite replies.");
  }
  if (avgTopHashtags > 0) {
    recommendations.push(`Use around ${Math.round(avgTopHashtags)} focused hashtags.`);
  }
  if (topMediaRate >= 0.5) {
    recommendations.push("Pair copy with visual media for stronger engagement.");
  }

  return {
    avgTopWords,
    avgBottomWords,
    avgTopHashtags,
    avgBottomHashtags,
    topQuestionRate,
    topMediaRate,
    winningChannels,
    recommendations,
  };
}

function buildPromptSummary({ topPerformers, bottomPerformers, patterns, avgScore }) {
  if (topPerformers.length === 0) return "";
  const lines = [
    `Workspace engagement benchmark: average score ${avgScore}.`,
    "Top-performing posts to emulate (hooks, structure, CTA):",
    ...topPerformers.map(
      (p, idx) =>
        `${idx + 1}. [${p.channel}, score ${p.actualScore}] "${summarizePostText(p.body, 140)}"`
    ),
  ];

  if (bottomPerformers.length > 0) {
    lines.push("Underperforming posts to avoid repeating (weak hooks, flat phrasing):");
    lines.push(
      ...bottomPerformers.map(
        (p, idx) =>
          `${idx + 1}. [${p.channel}, score ${p.actualScore}] "${summarizePostText(p.body, 140)}"`
      )
    );
  }

  if (patterns.recommendations.length > 0) {
    lines.push(`Winning patterns: ${patterns.recommendations.join(" ")}`);
  }

  return lines.join("\n");
}

/**
 * Collects published posts with PostMetrics for a workspace and returns the
 * top and bottom performers plus extracted patterns for draft generation (#22).
 */
async function buildPerformanceContext(
  workspaceId,
  { channel = null, topK = DEFAULT_TOP_K, bottomK = DEFAULT_BOTTOM_K, includeSimulated = undefined, limit = 150 } = {}
) {
  if (!workspaceId) {
    return {
      hasData: false,
      sampleCount: 0,
      usesSimulatedHistory: false,
      avgScore: 0,
      topPerformers: [],
      bottomPerformers: [],
      patterns: extractPatterns([], []),
      promptSummary: "",
      generatedAt: new Date().toISOString(),
    };
  }

  const normalizedFilter = normalizeChannelFilter(channel);
  const query = { workspaceId, status: "published" };
  const posts = await postModel.Post.find(query)
    .sort({ publishedAt: -1, createdAt: -1 })
    .limit(limit)
    .lean();

  if (!posts || posts.length === 0) {
    return {
      hasData: false,
      sampleCount: 0,
      usesSimulatedHistory: false,
      avgScore: 0,
      topPerformers: [],
      bottomPerformers: [],
      patterns: extractPatterns([], []),
      promptSummary: "",
      generatedAt: new Date().toISOString(),
    };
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
    const prev = linksByPostId.get(link.postId) || { clickCount: 0, formSubmissionCount: 0 };
    linksByPostId.set(link.postId, {
      clickCount: prev.clickCount + (Number(link.clickCount) || 0),
      formSubmissionCount: prev.formSubmissionCount + (Number(link.formSubmissionCount) || 0),
    });
  }

  const liveEntries = [];
  const simulatedEntries = [];

  for (const post of posts) {
    const metric = latestMetricByPostId.get(post._id);
    if (!metric) continue;

    const normCh = normalizeChannel(post.channel);
    if (normalizedFilter && normCh !== normalizedFilter) continue;

    const smartLinkStats = linksByPostId.get(post._id) || null;
    const actualScore = computeActualEngagementScore(metric, { smartLinkStats });
    const simulated = Boolean(metric.simulated || post.publishSimulated);

    const entry = {
      postId: post._id,
      channel: normCh,
      title: post.content?.title || "",
      body: post.content?.body || "",
      excerpt: summarizePostText(post.content?.body || "", 140),
      hashtags: Array.isArray(post.content?.hashtags) ? post.content.hashtags : [],
      mediaCount: Array.isArray(post.content?.mediaUrls) ? post.content.mediaUrls.length : 0,
      publishedAt: post.publishedAt ? new Date(post.publishedAt).toISOString() : null,
      simulated,
      actualScore: Math.round(actualScore * 100) / 100,
      metrics: {
        reach: Number(metric.reach) || 0,
        likes: Number(metric.likes) || 0,
        comments: Number(metric.comments) || 0,
        shares: Number(metric.shares) || 0,
        clicks: Number(metric.clicks) || 0,
      },
    };

    if (simulated) simulatedEntries.push(entry);
    else liveEntries.push(entry);
  }

  // If channel-filtered yielded nothing, retry across all workspace channels
  if (normalizedFilter && liveEntries.length === 0 && simulatedEntries.length === 0) {
    return buildPerformanceContext(workspaceId, {
      channel: null,
      topK,
      bottomK,
      includeSimulated,
      limit,
    });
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

  if (chosen.length === 0) {
    return {
      hasData: false,
      sampleCount: 0,
      usesSimulatedHistory: false,
      avgScore: 0,
      topPerformers: [],
      bottomPerformers: [],
      patterns: extractPatterns([], []),
      promptSummary: "",
      generatedAt: new Date().toISOString(),
    };
  }

  const sortedDesc = [...chosen].sort((a, b) => b.actualScore - a.actualScore);
  const effectiveTopK =
    chosen.length >= 2 && chosen.length <= topK
      ? Math.max(1, Math.floor(chosen.length / 2))
      : topK;
  const topPerformers = sortedDesc.slice(0, effectiveTopK);
  const topIds = new Set(topPerformers.map((p) => p.postId));

  // Keep bottom performers disjoint from top performers when possible
  const remainingAsc = [...chosen]
    .filter((p) => !topIds.has(p.postId))
    .sort((a, b) => a.actualScore - b.actualScore);
  const bottomPerformers = remainingAsc.slice(0, bottomK);

  const avgScore =
    Math.round((chosen.reduce((sum, p) => sum + p.actualScore, 0) / chosen.length) * 100) / 100;
  const patterns = extractPatterns(topPerformers, bottomPerformers);
  const promptSummary = buildPromptSummary({
    topPerformers,
    bottomPerformers,
    patterns,
    avgScore,
  });

  return {
    hasData: true,
    sampleCount: chosen.length,
    liveCount: liveEntries.length,
    simulatedCount: simulatedEntries.length,
    usesSimulatedHistory,
    avgScore,
    topPerformers,
    bottomPerformers,
    patterns,
    promptSummary,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Computes prediction residual calibration from evaluated PredictionRecords
 * so F06 predictions self-calibrate as new post metrics arrive (#22).
 */
async function getPredictionCalibration(workspaceId, { channel = null, limit = 50 } = {}) {
  if (!workspaceId) {
    return { evaluatedCount: 0, meanResidual: 0, meanAbsError: 0, biasApplied: 0 };
  }
  const normalizedChannel = normalizeChannelFilter(channel);
  const records = await predictionRecordModel.findByWorkspaceId(workspaceId, {
    limit,
    channel: normalizedChannel || undefined,
    evaluatedOnly: true,
  });

  if (!records || records.length === 0) {
    return { evaluatedCount: 0, meanResidual: 0, meanAbsError: 0, biasApplied: 0 };
  }

  let sumResidual = 0;
  let sumAbs = 0;
  for (const r of records) {
    const residual = Number(r.actualScore) - Number(r.predictedScore);
    sumResidual += residual;
    sumAbs += Math.abs(residual);
  }
  const meanResidual = sumResidual / records.length;
  const meanAbsError = sumAbs / records.length;

  // Apply shrinkage to avoid over-correcting on small sample sizes (k = 5)
  const shrinkage = records.length / (records.length + 5);
  const biasApplied = Math.round(meanResidual * shrinkage * 100) / 100;

  return {
    evaluatedCount: records.length,
    meanResidual: Math.round(meanResidual * 100) / 100,
    meanAbsError: Math.round(meanAbsError * 100) / 100,
    biasApplied,
  };
}

module.exports = {
  buildPerformanceContext,
  getPredictionCalibration,
  summarizePostText,
};
