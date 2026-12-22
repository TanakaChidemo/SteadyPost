const { can, refusalMessage } = require("../auth/permissions");
const postModel = require("../models/post.model");
const campaignModel = require("../models/campaign.model");

/**
 * Allows the request only if the member's role may take `action` in the
 * workspace resolved by `resolveWorkspace` (see auth/permissions.js).
 */
function requirePermission(action) {
  can("owner", action); // fail at startup on a misspelt action, not on first request
  return (req, res, next) => {
    if (!req.membership || !can(req.membership.role, action)) {
      return res.status(403).json({ error: refusalMessage(action), code: "FORBIDDEN" });
    }
    return next();
  };
}

function isApprovedAutoPublishCampaign(campaign) {
  return Boolean(campaign && campaign.allowEditorAutoPublish === true && campaign.approvedAt);
}

/**
 * Enforces `post.publish`, with the single explicit #25 exception:
 * an Editor may publish an already-`approved` post belonging to an
 * already-approved campaign where the Owner enabled `allowEditorAutoPublish`.
 */
async function requirePublishOrCampaignException(req, res, next) {
  if (!req.membership) {
    return res.status(403).json({ error: refusalMessage("post.publish"), code: "FORBIDDEN" });
  }
  if (can(req.membership.role, "post.publish")) {
    return next();
  }
  if (req.membership.role !== "editor") {
    return res.status(403).json({ error: refusalMessage("post.publish"), code: "FORBIDDEN" });
  }

  // Case 1: single post publish (/posts/:id/publish-now)
  if (req.params?.id) {
    const post = await postModel.findById(req.params.id);
    if (!post || post.workspaceId !== req.workspaceId || post.status !== "approved" || !post.campaignId) {
      return res.status(403).json({ error: refusalMessage("post.publish"), code: "FORBIDDEN" });
    }
    const campaign = await campaignModel.findByIdForWorkspace(post.campaignId, req.workspaceId);
    if (!isApprovedAutoPublishCampaign(campaign)) {
      return res.status(403).json({ error: refusalMessage("post.publish"), code: "FORBIDDEN" });
    }
    return next();
  }

  // Case 2: batch publish (/posts/publish-approved) scoped to an approved auto-publish campaign
  const { campaignId, postIds } = req.body || {};
  if (campaignId) {
    const campaign = await campaignModel.findByIdForWorkspace(campaignId, req.workspaceId);
    if (!isApprovedAutoPublishCampaign(campaign)) {
      return res.status(403).json({ error: refusalMessage("post.publish"), code: "FORBIDDEN" });
    }
    if (Array.isArray(postIds) && postIds.length > 0) {
      const posts = await Promise.all(postIds.map((id) => postModel.findById(id)));
      const allInCampaign = posts.every(
        (p) => p && p.workspaceId === req.workspaceId && p.campaignId === campaign.id && p.status === "approved"
      );
      if (!allInCampaign) {
        return res.status(403).json({ error: refusalMessage("post.publish"), code: "FORBIDDEN" });
      }
    }
    return next();
  }

  if (Array.isArray(postIds) && postIds.length > 0) {
    const posts = await Promise.all(postIds.map((id) => postModel.findById(id)));
    if (posts.some((p) => !p || p.workspaceId !== req.workspaceId || p.status !== "approved" || !p.campaignId)) {
      return res.status(403).json({ error: refusalMessage("post.publish"), code: "FORBIDDEN" });
    }
    const uniqueCampaignIds = [...new Set(posts.map((p) => p.campaignId))];
    const campaigns = await Promise.all(
      uniqueCampaignIds.map((cid) => campaignModel.findByIdForWorkspace(cid, req.workspaceId))
    );
    if (campaigns.every(isApprovedAutoPublishCampaign)) {
      return next();
    }
  }

  return res.status(403).json({ error: refusalMessage("post.publish"), code: "FORBIDDEN" });
}

module.exports = { requirePermission, requirePublishOrCampaignException };
