const express = require("express");
const { z } = require("zod");
const { requireAuth } = require("../middleware/auth");
const approvalLinkService = require("../services/approvalLink.service");
const approvalService = require("../services/approval.service");
const { ApprovalError } = approvalService;
const membershipModel = require("../models/membership.model");
const workspaceModel = require("../models/workspace.model");
const postModel = require("../models/post.model");
const campaignModel = require("../models/campaign.model");
const userModel = require("../models/user.model");
const { withId } = require("../utils/id");
const { refusalMessage } = require("../auth/permissions");

const router = express.Router();
router.use(requireAuth);

const pendingActionSchema = z.object({
  action: z.enum(["approve", "request_changes", "reject"]),
  comment: z.string().trim().max(1000).optional().default(""),
});

/**
 * GET /api/v1/approvals/pending
 * Lists all `pending_approval` posts across every active workspace where the
 * authenticated user is an Owner (#25).
 */
router.get("/pending", async (req, res) => {
  const memberships = await membershipModel.Membership.find({
    userId: req.user.id,
    role: "owner",
    status: "active",
  }).lean();

  if (!memberships.length) {
    return res.json({ items: [], total: 0, workspaceCount: 0 });
  }

  const candidateWsIds = memberships.map((m) => m.workspaceId);
  const workspaces = await workspaceModel.Workspace.find({
    _id: { $in: candidateWsIds },
    archivedAt: null,
  }).lean();

  if (!workspaces.length) {
    return res.json({ items: [], total: 0, workspaceCount: 0 });
  }

  const wsMap = new Map(workspaces.map((w) => [w._id, w.name]));
  const ownerWsIds = workspaces.map((w) => w._id);

  const pendingPosts = await postModel.Post.find({
    workspaceId: { $in: ownerWsIds },
    status: "pending_approval",
  })
    .sort({ updatedAt: -1 })
    .limit(200)
    .lean();

  if (!pendingPosts.length) {
    return res.json({ items: [], total: 0, workspaceCount: ownerWsIds.length });
  }

  const authorIds = [...new Set(pendingPosts.map((p) => p.authorId).filter(Boolean))];
  const campaignIds = [...new Set(pendingPosts.map((p) => p.campaignId).filter(Boolean))];

  const [authors, campaigns] = await Promise.all([
    authorIds.length
      ? userModel.User.find({ _id: { $in: authorIds } }, { name: 1, email: 1 }).lean()
      : [],
    campaignIds.length
      ? campaignModel.Campaign.find({ _id: { $in: campaignIds } }, { name: 1 }).lean()
      : [],
  ]);

  const authorMap = new Map(authors.map((u) => [u._id, u.name || u.email]));
  const campaignMap = new Map(campaigns.map((c) => [c._id, c.name]));

  const items = pendingPosts.map((raw) => {
    const post = withId(raw);
    return {
      ...post,
      workspaceName: wsMap.get(post.workspaceId) || "Workspace",
      authorName: authorMap.get(post.authorId) || "Team member",
      campaignName: post.campaignId ? campaignMap.get(post.campaignId) || null : null,
      guardrails: post.aiMetadata?.guardrails || null,
    };
  });

  return res.json({
    items,
    total: items.length,
    workspaceCount: ownerWsIds.length,
  });
});

/**
 * POST /api/v1/approvals/pending/:postId/action
 * Lets an Owner approve, request changes, or reject a pending post from the
 * cross-workspace approvals screen without switching active workspace (#25).
 */
router.post("/pending/:postId/action", async (req, res) => {
  const parsed = pendingActionSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", details: parsed.error.issues });
  }

  const post = await postModel.findById(req.params.postId);
  if (!post) {
    return res.status(404).json({ error: "Post not found" });
  }

  const membership = await membershipModel.Membership.findOne({
    workspaceId: post.workspaceId,
    userId: req.user.id,
    status: "active",
  }).lean();

  if (!membership || membership.role !== "owner") {
    return res.status(403).json({ error: refusalMessage("post.review"), code: "FORBIDDEN" });
  }

  try {
    const result = await approvalService.applyApprovalAction({
      workspaceId: post.workspaceId,
      postId: post.id,
      actorId: req.user.id,
      role: membership.role,
      action: parsed.data.action,
      comment: parsed.data.comment,
    });
    return res.json(result);
  } catch (err) {
    if (err instanceof ApprovalError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    throw err;
  }
});

// Uses a single-use approval link (F10). It acts on the workspace and post the
// link was sent for, not whichever business the person has open.
router.post("/redeem", async (req, res) => {
  try {
    const result = await approvalLinkService.redeem({ token: req.body?.token, actorId: req.user.id });
    return res.json(result);
  } catch (err) {
    if (err instanceof ApprovalError) return res.status(err.status).json({ error: err.message, code: err.code });
    throw err;
  }
});

module.exports = router;
