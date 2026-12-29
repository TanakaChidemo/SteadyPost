/** Snoozing a nudge (F11, #24.4), from Telegram or the app. */
const { Opportunity } = require("../../models/opportunity.model");
const feedback = require("./feedback");

const SNOOZE_MS = 4 * 60 * 60 * 1000;
// Nudges go out in the hourly run, so one due any later than this before its expiry could miss it.
const LAST_RUN_MARGIN_MS = 60 * 60 * 1000;

class SnoozeError extends Error {
  constructor(message) {
    super(message);
    this.status = 409;
    this.code = "TOO_LATE";
  }
}

/**
 * Puts the opportunity off for 4 hours, or less if it runs out sooner.
 * Returns { until, recorded }: when it's due again, and what feedback.recordResponse()
 * returned (null if the opportunity is gone). claimDue() then sends it like any other: it
 * waits for quiet hours to end and counts against the daily cap.
 */
async function snooze(opportunity, { feedbackNote, now = new Date() } = {}) {
  const latest = opportunity.expiresAt ? new Date(opportunity.expiresAt).getTime() - LAST_RUN_MARGIN_MS : Infinity;
  const until = new Date(Math.min(now.getTime() + SNOOZE_MS, latest));
  if (until <= now) throw new SnoozeError("This runs out too soon to snooze.");

  // Not sent yet (answered in the app first): its first send waits instead.
  const field = opportunity.status === "sent" ? "snoozedUntil" : "sendAfter";
  await Opportunity.updateOne(
    { _id: opportunity.id, workspaceId: opportunity.workspaceId, status: opportunity.status },
    { $set: { [field]: until } }
  );
  const recorded = await feedback.recordResponse(opportunity.workspaceId, opportunity.id, { response: "snoozed", feedbackNote });
  return { until, recorded };
}

module.exports = { SNOOZE_MS, snooze };
