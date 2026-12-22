const express = require("express");
const controller = require("../controllers/feedback.controller");
const { requireAuth } = require("../middleware/auth");
const { resolveWorkspace } = require("../middleware/workspaceContext");
const { requirePermission } = require("../middleware/requirePermission");

const router = express.Router();
router.use(requireAuth, resolveWorkspace);

router.get("/summary", requirePermission("post.read"), controller.getSummary);
router.post("/compare", requirePermission("ai.use"), controller.createComparison);
router.post("/compare/:id/vote", requirePermission("ai.use"), controller.voteComparison);
router.get("/comparisons", requirePermission("post.read"), controller.listComparisons);

module.exports = router;
