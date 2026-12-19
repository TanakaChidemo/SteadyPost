const express = require("express");
const controller = require("../controllers/prediction.controller");
const { requireAuth } = require("../middleware/auth");
const { resolveWorkspace } = require("../middleware/workspaceContext");
const { requirePermission } = require("../middleware/requirePermission");

const router = express.Router();
router.use(requireAuth, resolveWorkspace);

router.post("/score", requirePermission("ai.use"), controller.score);
router.get("/history", requirePermission("post.read"), controller.listHistory);
router.get("/accuracy", requirePermission("post.read"), controller.getAccuracy);
router.post("/evaluate", requirePermission("post.read"), controller.evaluate);

module.exports = router;
