const express = require("express");
const controller = require("../controllers/internal.controller");
const { requireJobSecret } = require("../middleware/requireJobSecret");

// Called by Cloud Scheduler, not by people: guarded by a shared secret, not a sign-in.
const router = express.Router();
router.use(requireJobSecret);

router.post("/opportunities/run", controller.runOpportunities);

module.exports = router;
