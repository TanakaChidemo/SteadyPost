const express = require("express");
const rateLimit = require("express-rate-limit");
const aiController = require("../controllers/ai.controller");
const postController = require("../controllers/post.controller");
const imageController = require("../controllers/image.controller");
const { requireAuth } = require("../middleware/auth");
const { resolveWorkspace } = require("../middleware/workspaceContext");
const { requirePermission } = require("../middleware/requirePermission");

const router = express.Router();
router.use(requireAuth, resolveWorkspace);

router.get(
  "/models",
  requirePermission("ai.use"),
  aiController.getModels
);
router.post(
  "/generate-caption",
  requirePermission("ai.use"),
  aiController.generateCaption
);
router.post(
  "/suggest-hashtags",
  requirePermission("ai.use"),
  aiController.suggestHashtags
);
router.post(
  "/repurpose",
  requirePermission("ai.use"),
  aiController.repurposeContent
);
router.post(
  "/generate-variants",
  requirePermission("ai.use"),
  postController.generateVariants
);

// F18 (#09): AI images in the composer. Each generation calls the image
// service on the user's behalf, so it has its own, lower limit (4 variants a
// go, 15 goes in 15 minutes).
const imageLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || req.ip,
  message: { error: "You've made a lot of images in a short time. Wait a few minutes and try again.", code: "RATE_LIMITED" },
});

router.get("/images/providers", requirePermission("ai.use"), imageController.getProviders);
router.post("/images/suggest-prompt", requirePermission("ai.use"), imageController.suggestPrompt);
router.post("/images/generate", requirePermission("ai.use"), imageLimiter, imageController.generate);

module.exports = router;
