const postModel = require("../models/post.model");
const postMetricsModel = require("../models/postMetrics.model");

/**
 * Records what an adapter's getMetrics returned for a post: a snapshot of
 * real (or clearly simulated) numbers, or, when the platform wouldn't share
 * them, the reason, so the app can say so instead of showing made-up numbers.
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
  return { snapshot, metricsError: null };
}

module.exports = { recordMetrics };
