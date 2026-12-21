const express = require("express");
const controller = require("../controllers/inquiry.controller");
const { requireAuth } = require("../middleware/auth");
const { resolveWorkspace } = require("../middleware/workspaceContext");
const { requirePermission } = require("../middleware/requirePermission");

const router = express.Router();
router.use(requireAuth, resolveWorkspace);

router.get("/", requirePermission("inquiry.read"), controller.list);
router.get("/summary", requirePermission("inquiry.read"), controller.summary);
router.get("/:id", requirePermission("inquiry.read"), controller.getById);
router.patch("/:id", requirePermission("inquiry.manage"), controller.update);
router.delete("/:id", requirePermission("inquiry.delete"), controller.remove);

module.exports = router;
