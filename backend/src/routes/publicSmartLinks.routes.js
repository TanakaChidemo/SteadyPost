const express = require("express");
const controller = require("../controllers/smartLink.controller");
const {
  publicClickLimiter,
  publicSubmitLimiter,
  perSlugSubmitLimiter,
} = require("../middleware/publicRateLimit");

const router = express.Router();

// Untrusted public landing page & conversion intake endpoints (F25)
router.get("/:slug", publicClickLimiter, controller.getPublicLanding);
router.post("/:slug/click", publicClickLimiter, controller.trackPublicClick);
router.post("/:slug/submit", publicSubmitLimiter, perSlugSubmitLimiter, controller.submitPublicInquiry);
router.post("/:slug/action", publicSubmitLimiter, controller.trackPublicAction);

module.exports = router;
