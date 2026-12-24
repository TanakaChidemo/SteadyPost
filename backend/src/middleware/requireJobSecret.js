const crypto = require("crypto");

/**
 * Guards internal job endpoints called by Cloud Scheduler (F11, #24.2): the
 * X-SteadyPost-Job-Secret header must equal OPPORTUNITY_JOB_SECRET.
 * With no secret set, the endpoints are off (503) rather than open.
 */
const HEADER = "X-SteadyPost-Job-Secret";

const digest = (value) => crypto.createHash("sha256").update(String(value)).digest();

function requireJobSecret(req, res, next) {
  const expected = process.env.OPPORTUNITY_JOB_SECRET;
  if (!expected) return res.status(503).json({ error: "Internal jobs aren't set up on this server", code: "JOBS_NOT_CONFIGURED" });
  const got = req.get(HEADER);
  // Compared as hashes, so the check takes the same time whatever was sent.
  if (!got || !crypto.timingSafeEqual(digest(got), digest(expected))) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  return next();
}

module.exports = { requireJobSecret, HEADER };
