const rateLimit = require("express-rate-limit");

/**
 * Builds dedicated rate limiters for untrusted public Smart Link endpoints (F25).
 * Factory functions allow tests to instantiate fresh limiters with tighter caps
 * without sharing state across suites.
 */
function createPublicClickLimiter(overrides = {}) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many requests. Please try again shortly.", code: "RATE_LIMITED" },
    ...overrides,
  });
}

function createPublicSubmitLimiter(overrides = {}) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: "Too many submissions from your network. Please wait a few minutes and try again.",
      code: "RATE_LIMITED",
    },
    ...overrides,
  });
}

function createPerSlugSubmitLimiter(overrides = {}) {
  return rateLimit({
    windowMs: 10 * 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => `${req.ip || "unknown"}:${req.params.slug || "none"}`,
    message: {
      error: "You have already submitted several inquiries for this post. Please wait before trying again.",
      code: "RATE_LIMITED",
    },
    ...overrides,
  });
}

const publicClickLimiter = createPublicClickLimiter();
const publicSubmitLimiter = createPublicSubmitLimiter();
const perSlugSubmitLimiter = createPerSlugSubmitLimiter();

module.exports = {
  createPublicClickLimiter,
  createPublicSubmitLimiter,
  createPerSlugSubmitLimiter,
  publicClickLimiter,
  publicSubmitLimiter,
  perSlugSubmitLimiter,
};
