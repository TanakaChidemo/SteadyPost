/**
 * Canonical engagement score calculation shared across PostMetrics,
 * metricsRecorder, and F06 Engagement Prediction so predicted and actual
 * scores always use the exact same target scale.
 */
function computeActualEngagementScore(metrics = {}, { smartLinkStats = null } = {}) {
  const likes = Number(metrics?.likes) || 0;
  const comments = Number(metrics?.comments) || 0;
  const shares = Number(metrics?.shares) || 0;
  const clicks = Number(metrics?.clicks) || 0;
  const reach = Number(metrics?.reach) || 0;
  const submissions =
    Number(metrics?.formSubmissions) ||
    Number(smartLinkStats?.formSubmissionCount) ||
    0;
  const actionClicks =
    Number(metrics?.actionClicks) ||
    Number(smartLinkStats?.actionClickCount) ||
    0;

  const raw =
    likes * 1 +
    comments * 2 +
    shares * 3 +
    clicks * 1.5 +
    Math.round(reach * 0.05) +
    submissions * 5 +
    actionClicks * 3;

  return Math.round(Math.max(raw, 0) * 10000) / 10000;
}

module.exports = { computeActualEngagementScore };
