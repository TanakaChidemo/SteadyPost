const logger = require("../config/logger");
const postModel = require("../models/post.model");
const postMetricsModel = require("../models/postMetrics.model");
const smartLinkModel = require("../models/smartLink.model");
const predictionRecordModel = require("../models/predictionRecord.model");
const { computeActualEngagementScore } = require("./prediction/engagementScore");

async function aggregateSmartLinkStats(postId) {
  const links = await smartLinkModel.findByPostId(postId).catch(() => []);
  if (!Array.isArray(links) || links.length === 0) return null;
  return {
    clickCount: links.reduce((sum, l) => sum + (Number(l.clickCount) || 0), 0),
    formSubmissionCount: links.reduce((sum, l) => sum + (Number(l.formSubmissionCount) || 0), 0),
    actionClickCount: links.reduce((sum, l) => sum + (Number(l.actionClickCount) || 0), 0),
  };
}

/**
 * Reconciles a post's F06 PredictionRecord actualScore from real SmartLink
 * clicks, form submissions, and click-to-Telegram/call actions (#12 -> #19/#22).
 * Only runs for published posts so draft previews/tests never populate actualScore
 * prematurely or pollute /predictions/accuracy.
 */
async function reconcileSmartLinkConversion(postId) {
  if (!postId) return null;
  try {
    const post = await postModel.findById(postId).catch(() => null);
    if (!post || post.status !== "published") return null;

    const [latestMetrics, smartLinkStats] = await Promise.all([
      postMetricsModel.getLatestByPostId(postId).catch(() => null),
      aggregateSmartLinkStats(postId),
    ]);
    if (!smartLinkStats) return null;

    const baseMetrics = latestMetrics
      ? {
          ...latestMetrics,
          clicks: Math.max(Number(latestMetrics.clicks) || 0, smartLinkStats.clickCount),
        }
      : {
          reach: 0,
          likes: 0,
          comments: 0,
          shares: 0,
          clicks: smartLinkStats.clickCount,
        };

    const actualScore = computeActualEngagementScore(baseMetrics, { smartLinkStats });
    await predictionRecordModel.updateActualScoreForPost(postId, actualScore);
    return actualScore;
  } catch (err) {
    logger.warn({ postId, err: err.message }, "Could not reconcile SmartLink conversion into PredictionRecord");
    return null;
  }
}

/**
 * Records what an adapter's getMetrics returned for a post: a snapshot of
 * real (or clearly simulated) numbers, or, when the platform wouldn't share
 * them, the reason, so the app can say so instead of showing made-up numbers.
 *
 * Also reconciles actualScore & evaluationDelta on any PredictionRecord stored
 * for the post (F06) so model accuracy stays up to date automatically.
 *
 * @returns {Promise<{ snapshot: object|null, metricsError: object|null }>}
 */
async function recordMetrics(postId, metrics) {
  if (!metrics) return { snapshot: null, metricsError: null };

  if (metrics.unavailable) {
    const metricsError = { reason: metrics.reason || "Metrics are unavailable.", at: new Date() };
    await postModel.updateById(postId, { metricsError });
    return { snapshot: null, metricsError };
  }

  const snapshot = await postMetricsModel.create({
    postId,
    reach: metrics.reach === null ? null : metrics.reach || 0,
    likes: metrics.likes === null ? null : metrics.likes || 0,
    comments: metrics.comments === null ? null : metrics.comments || 0,
    shares: metrics.shares === null ? null : metrics.shares || 0,
    clicks: metrics.clicks === null ? null : metrics.clicks || 0,
    simulated: Boolean(metrics.simulated),
    captureTime: new Date(),
  });
  await postModel.updateById(postId, { metricsError: null });

  // Non-blocking F06 actual-score reconciliation
  try {
    const smartLinkStats = await aggregateSmartLinkStats(postId);
    const effectiveSnapshot = smartLinkStats
      ? {
          ...snapshot,
          clicks: Math.max(Number(snapshot.clicks) || 0, smartLinkStats.clickCount),
        }
      : snapshot;
    const actualScore = computeActualEngagementScore(effectiveSnapshot, { smartLinkStats });
    await predictionRecordModel.updateActualScoreForPost(postId, actualScore);
  } catch (err) {
    logger.warn({ postId, err: err.message }, "Could not reconcile PredictionRecord actualScore");
  }

  return { snapshot, metricsError: null };
}

module.exports = { recordMetrics, reconcileSmartLinkConversion };
