const logger = require("../config/logger");
const postModel = require("../models/post.model");
const postMetricsModel = require("../models/postMetrics.model");
const smartLinkModel = require("../models/smartLink.model");
const predictionRecordModel = require("../models/predictionRecord.model");
const { computeActualEngagementScore } = require("./prediction/engagementScore");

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
    reach: metrics.reach || 0,
    likes: metrics.likes || 0,
    comments: metrics.comments || 0,
    shares: metrics.shares || 0,
    clicks: metrics.clicks || 0,
    simulated: Boolean(metrics.simulated),
    captureTime: new Date(),
  });
  await postModel.updateById(postId, { metricsError: null });

  // Non-blocking F06 actual-score reconciliation
  try {
    let smartLinkStats = null;
    const links = await smartLinkModel.findByPostId(postId).catch(() => []);
    if (Array.isArray(links) && links.length > 0) {
      smartLinkStats = {
        clickCount: links.reduce((sum, l) => sum + (Number(l.clickCount) || 0), 0),
        actionClickCount: links.reduce((sum, l) => sum + (Number(l.actionClickCount) || 0), 0),
        formSubmissionCount: links.reduce((sum, l) => sum + (Number(l.formSubmissionCount) || 0), 0),
      };
    }
    const actualScore = computeActualEngagementScore(snapshot, { smartLinkStats });
    await predictionRecordModel.updateActualScoreForPost(postId, actualScore);
  } catch (err) {
    logger.warn({ postId, err: err.message }, "Could not reconcile PredictionRecord actualScore");
  }

  return { snapshot, metricsError: null };
}

module.exports = { recordMetrics };
