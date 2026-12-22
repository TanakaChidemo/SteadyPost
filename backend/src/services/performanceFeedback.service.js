const predictionRecordModel = require("../models/predictionRecord.model");
const { normalizeChannel, normalizeChannelFilter } = require("./prediction/channelNormalizer");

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

function buildPromptSummary({ topPerformers, bottomPerformers, patterns, avgScore, channelLabel = null }) {
  if (topPerformers.length === 0) return "";
  const scope = channelLabel ? `${channelLabel} engagement benchmark` : "Workspace engagement benchmark";
  const lines = [
    `${scope}: average score ${avgScore}.`,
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

function emptyPerformanceContext() {
  return {
    hasData: false,
    sampleCount: 0,
    liveCount: 0,
    simulatedCount: 0,
    usesSimulatedHistory: false,
    avgScore: 0,
    topPerformers: [],
    bottomPerformers: [],
    patterns: extractPatterns([], []),
    promptSummary: "",
    generatedAt: new Date().toISOString(),
  };
}

function summarizeHistoryEntries(entries, { topK = DEFAULT_TOP_K, bottomK = DEFAULT_BOTTOM_K, meta = {}, channelLabel = null } = {}) {
  if (!entries || entries.length === 0) {
    return emptyPerformanceContext();
  }

  const normalized = entries.map((h) => ({
    postId: h.postId || h.id,
    channel: normalizeChannel(h.channel),
    body: h.body || "",
    excerpt: summarizePostText(h.body || "", 140),
    hashtags: Array.isArray(h.hashtags) ? h.hashtags : [],
    mediaCount: Array.isArray(h.mediaUrls) ? h.mediaUrls.length : 0,
    publishedAt: h.publishedAt || null,
    simulated: Boolean(h.simulated),
    actualScore: Math.round((Number(h.actualScore) || 0) * 100) / 100,
    metrics: h.metrics || {},
  }));

  const sortedDesc = [...normalized].sort((a, b) => b.actualScore - a.actualScore);
  const effectiveTopK =
    normalized.length >= 2 && normalized.length <= topK
      ? Math.max(1, Math.floor(normalized.length / 2))
      : topK;
  const topPerformers = sortedDesc.slice(0, effectiveTopK);
  const topIds = new Set(topPerformers.map((p) => p.postId));

  const remainingAsc = [...normalized]
    .filter((p) => !topIds.has(p.postId))
    .sort((a, b) => a.actualScore - b.actualScore);
  const bottomPerformers = remainingAsc.slice(0, bottomK);

  const avgScore =
    Math.round((normalized.reduce((sum, p) => sum + p.actualScore, 0) / normalized.length) * 100) / 100;
  const patterns = extractPatterns(topPerformers, bottomPerformers);
  const promptSummary = buildPromptSummary({
    topPerformers,
    bottomPerformers,
    patterns,
    avgScore,
    channelLabel,
  });

  return {
    hasData: true,
    sampleCount: normalized.length,
    liveCount: meta.liveCount ?? normalized.filter((e) => !e.simulated).length,
    simulatedCount: meta.simulatedCount ?? normalized.filter((e) => e.simulated).length,
    usesSimulatedHistory: Boolean(meta.usesSimulatedHistory),
    avgScore,
    topPerformers,
    bottomPerformers,
    patterns,
    promptSummary,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Collects published posts with PostMetrics for a workspace (reusing
 * predictionService.loadWorkspaceHistory so metrics + SmartLink click/tap/form
 * scoring stay identical) and returns top/bottom performers + patterns (#22).
 */
async function buildPerformanceContext(
  workspaceId,
  { channel = null, topK = DEFAULT_TOP_K, bottomK = DEFAULT_BOTTOM_K, includeSimulated = undefined, limit = 150 } = {}
) {
  if (!workspaceId) return emptyPerformanceContext();

  // Lazy require to avoid circular dependency with predictionService
  const { loadWorkspaceHistory } = require("./prediction/predictionService");
  const historyResult = await loadWorkspaceHistory(workspaceId, {
    channel,
    includeSimulated,
    limit,
  });

  if (!historyResult.history || historyResult.history.length === 0) {
    return emptyPerformanceContext();
  }

  const normalizedFilter = normalizeChannelFilter(channel);
  const filtered = normalizedFilter
    ? historyResult.history.filter((h) => normalizeChannel(h.channel) === normalizedFilter)
    : historyResult.history;

  // If channel-filtered yielded nothing, fall back to workspace-wide history
  const entries = filtered.length > 0 ? filtered : historyResult.history;
  const label = filtered.length > 0 && normalizedFilter ? normalizedFilter : null;

  return summarizeHistoryEntries(entries, {
    topK,
    bottomK,
    meta: historyResult,
    channelLabel: label,
  });
}

/**
 * Builds per-channel performance contexts in a single workspace history fetch
 * so multi-channel drafts, campaign plans, and monthly plans give each channel
 * its own top/bottom performers and patterns (#22).
 */
async function buildPerChannelPerformanceContext(
  workspaceId,
  channels = [],
  { topK = DEFAULT_TOP_K, bottomK = DEFAULT_BOTTOM_K, includeSimulated = undefined, limit = 150 } = {}
) {
  if (!workspaceId) {
    return { ...emptyPerformanceContext(), byChannel: {} };
  }

  const { loadWorkspaceHistory } = require("./prediction/predictionService");
  const historyResult = await loadWorkspaceHistory(workspaceId, {
    includeSimulated,
    limit,
  });

  if (!historyResult.history || historyResult.history.length === 0) {
    return { ...emptyPerformanceContext(), byChannel: {} };
  }

  const overall = summarizeHistoryEntries(historyResult.history, {
    topK,
    bottomK,
    meta: historyResult,
  });

  const normalizedChannels = [
    ...new Set((Array.isArray(channels) ? channels : []).map((c) => normalizeChannel(c)).filter(Boolean)),
  ];

  const byChannel = {};
  for (const ch of normalizedChannels) {
    const chEntries = historyResult.history.filter((h) => normalizeChannel(h.channel) === ch);
    byChannel[ch] =
      chEntries.length > 0
        ? summarizeHistoryEntries(chEntries, { topK, bottomK, meta: historyResult, channelLabel: ch })
        : overall;
  }

  return {
    ...overall,
    byChannel,
  };
}

/**
 * Computes prediction residual calibration from evaluated PredictionRecords
 * scoped to `modelVersion` (falling back to predictedScore only for legacy
 * records that predate `rawPredictedScore`), so F06 never calibrates its own
 * corrections or mixes biases across model versions (#22).
 */
async function getPredictionCalibration(
  workspaceId,
  { channel = null, modelVersion = null, limit = 50 } = {}
) {
  if (!workspaceId) {
    return { evaluatedCount: 0, modelVersion: modelVersion || null, meanResidual: 0, meanAbsError: 0, biasApplied: 0 };
  }
  const normalizedChannel = normalizeChannelFilter(channel);
  const records = await predictionRecordModel.findByWorkspaceId(workspaceId, {
    limit,
    channel: normalizedChannel || undefined,
    modelVersion: modelVersion || undefined,
    evaluatedOnly: true,
  });

  if (!records || records.length === 0) {
    return { evaluatedCount: 0, modelVersion: modelVersion || null, meanResidual: 0, meanAbsError: 0, biasApplied: 0 };
  }

  let sumResidual = 0;
  let sumAbs = 0;
  for (const r of records) {
    const basePred = r.rawPredictedScore ?? r.predictedScore;
    const residual = Number(r.actualScore) - Number(basePred);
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
    modelVersion: modelVersion || null,
    meanResidual: Math.round(meanResidual * 100) / 100,
    meanAbsError: Math.round(meanAbsError * 100) / 100,
    biasApplied,
  };
}

module.exports = {
  buildPerformanceContext,
  buildPerChannelPerformanceContext,
  getPredictionCalibration,
  summarizePostText,
};
