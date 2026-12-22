const express = require("express");
const controller = require("../controllers/smartLink.controller");
const { requireAuth } = require("../middleware/auth");
const { resolveWorkspace } = require("../middleware/workspaceContext");
const { requirePermission } = require("../middleware/requirePermission");

const router = express.Router();
router.use(requireAuth, resolveWorkspace);

router.get("/", requirePermission("inquiry.read"), controller.listSmartLinks);

module.exports = router;
