const express = require("express");
const controller = require("../controllers/campaign.controller");
const { requireAuth } = require("../middleware/auth");
const { resolveWorkspace } = require("../middleware/workspaceContext");
const { requirePermission } = require("../middleware/requirePermission");

const router = express.Router();
router.use(requireAuth, resolveWorkspace);

router.get("/", requirePermission("campaign.read"), controller.list);
router.post("/", requirePermission("campaign.write"), controller.create);
router.post("/plan", requirePermission("campaign.write"), controller.plan);
router.get("/monthly-suggestions", requirePermission("campaign.read"), controller.monthlySuggestions);
router.post("/monthly-plan", requirePermission("campaign.write"), controller.monthlyPlan);
router.get("/:id", requirePermission("campaign.read"), controller.getById);
router.put("/:id", requirePermission("campaign.write"), controller.update);
router.delete("/:id", requirePermission("campaign.delete"), controller.remove);
router.post("/:id/posts", requirePermission("campaign.write"), controller.addPosts);
router.post("/:id/submit-all", requirePermission("post.submit"), controller.submitAll);
router.post("/:id/approve-all", requirePermission("post.review"), controller.approveAll);
router.post("/:id/auto-publish", requirePermission("post.review"), controller.setAutoPublish);

module.exports = router;
