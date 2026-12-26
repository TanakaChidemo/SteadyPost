const { runOpportunityTriggers } = require("../services/opportunities/opportunityJob");

/**
 * POST /internal/opportunities/run — one run of the opportunity triggers
 * (F11, #24.2), called hourly by Cloud Scheduler. Answers once the run is
 * done, with what it did.
 */
async function runOpportunities(req, res) {
  res.json(await runOpportunityTriggers());
}

module.exports = { runOpportunities };
