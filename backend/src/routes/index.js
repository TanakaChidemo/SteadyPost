const express = require("express");

const authRoutes = require("./auth.routes");
const contentRoutes = require("./content.routes");
const aiRoutes = require("./ai.routes");
const publishRoutes = require("./publish.routes");
const socialAccountRoutes = require("./socialAccounts.routes");
const workspaceRoutes = require("./workspace.routes");
const businessProfileRoutes = require("./businessProfile.routes");
const postRoutes = require("./post.routes");
const opportunityRoutes = require("./opportunity.routes");
const websiteRoutes = require("./website.routes");
const guardrailsRoutes = require("./guardrails.routes");
const approvalsRoutes = require("./approvals.routes");
const channelSetupRoutes = require("./channelSetup.routes");
const campaignRoutes = require("./campaign.routes");
const predictionRoutes = require("./prediction.routes");
const feedbackRoutes = require("./feedback.routes");
const publicSmartLinkRoutes = require("./publicSmartLinks.routes");
const smartLinkRoutes = require("./smartLink.routes");
const inquiryRoutes = require("./inquiry.routes");
const telegramRoutes = require("./telegram.routes");
const internalRoutes = require("./internal.routes");

const router = express.Router();

router.use("/auth", authRoutes);
router.use("/workspaces", workspaceRoutes);
router.use("/business-profile", businessProfileRoutes);
router.use("/posts", postRoutes);
router.use("/campaigns", campaignRoutes);
router.use("/opportunities", opportunityRoutes);
router.use("/content", contentRoutes);
router.use("/ai", aiRoutes);
router.use("/guardrails", guardrailsRoutes);
router.use("/predictions", predictionRoutes);
router.use("/feedback", feedbackRoutes);
router.use("/publish", publishRoutes);
router.use("/social-accounts", socialAccountRoutes);
router.use("/website", websiteRoutes);
router.use("/approvals", approvalsRoutes);
router.use("/channel-setup", channelSetupRoutes);
router.use("/public/smart-links", publicSmartLinkRoutes);
router.use("/smart-links", smartLinkRoutes);
router.use("/inquiries", inquiryRoutes);
router.use("/telegram", telegramRoutes);
router.use("/internal", internalRoutes);

module.exports = router;
