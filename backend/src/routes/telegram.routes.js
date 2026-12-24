const express = require("express");
const telegramController = require("../controllers/telegram.controller");
const { requireAuth } = require("../middleware/auth");

// Linking is per person, not per business: one Telegram chat gets the nudges
// for every business the person is on (F11, #24.1). The webhook is mounted in
// app.js, ahead of the rate limiter.
const router = express.Router();

router.get("/status", requireAuth, telegramController.status);
router.post("/link", requireAuth, telegramController.startLink);
router.delete("/link", requireAuth, telegramController.unlink);

module.exports = router;
