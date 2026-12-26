/**
 * Runs the opportunity triggers once (F11, #24.2), as the hourly Cloud
 * Scheduler job would, and prints what it did. For local development:
 *
 *   docker exec steadypost_backend node scripts/run-opportunities.js
 *
 * It writes pending opportunities to the database in MONGODB_URI, so point
 * that at a local or test database, not production.
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const mongoose = require("mongoose");
const { runOpportunityTriggers } = require("../src/services/opportunities/opportunityJob");

async function main() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is not set in the environment or backend/.env");
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  try {
    console.log(JSON.stringify(await runOpportunityTriggers(), null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
