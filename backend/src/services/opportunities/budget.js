/**
 * The notification budget (F11, #24.3): which nudges may go out now.
 *
 * ./sender (#24.4) calls claimDue() and sends what it returns. Each one claimed has
 * already been counted against the business's daily cap and marked sent, so:
 * - the cap is never exceeded, even with two runs at once (the count is one
 *   atomic update per nudge, see notificationSettings.reserveSend);
 * - the same nudge is never handed out twice (ready → sent is atomic too);
 * - nothing goes out during quiet hours, on the business's own clock;
 * - a snoozed nudge coming back counts against the cap like any other;
 * - one that's been answered already (in the app, or approved) isn't sent.
 * If sending then fails, unclaim() puts it back and frees its place.
 */
const opportunityModel = require("../../models/opportunity.model");
const notificationSettingsModel = require("../../models/notificationSettings.model");
const { withId } = require("../../utils/id");
const { validTimeZone, localYmd } = require("./localDate");
const { isQuiet } = require("./quietHours");
const { dailyCapOf } = require("./pipeline");

const { Opportunity } = opportunityModel;

/** The business's local date at `now`, which the daily cap counts by. */
const budgetDay = (settings, now) => localYmd(now, validTimeZone(settings?.quietHours?.timeZone));

/**
 * Claims the workspace's nudges that may go out at `now`, best first: ready
 * ones whose sendAfter has come, and snoozed ones whose snooze is over (not
 * past their expiry). Returns them (status now "sent", sendLog updated), at
 * most as many as the day's cap still allows; none during quiet hours.
 * `accept(opportunity)`, when given, is asked before each one is counted:
 * one it answers false for is left as it is and takes no place under the cap.
 */
async function claimDue(workspaceId, now = new Date(), { accept = null } = {}) {
  const settings = await notificationSettingsModel.ensure(workspaceId);
  if (isQuiet(settings.quietHours, now)) return [];
  const day = budgetDay(settings, now);
  const cap = dailyCapOf(settings);

  const due = await Opportunity.find({
    workspaceId,
    ownerResponse: { $in: [null, "snoozed"] },
    $and: [
      { $or: [{ status: "ready", sendAfter: { $lte: now } }, { status: "sent", snoozedUntil: { $ne: null, $lte: now } }] },
      { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
    ],
  })
    .sort({ relevanceScore: -1, createdAt: 1 })
    .lean();

  const claimed = [];
  for (const o of due) {
    if (accept && !(await accept(withId(o)))) continue;
    if (!(await notificationSettingsModel.reserveSend(workspaceId, { day, cap }))) break;
    const filter = o.status === "ready" ? { _id: o._id, status: "ready" } : { _id: o._id, status: "sent", snoozedUntil: o.snoozedUntil };
    const taken = await Opportunity.findOneAndUpdate(
      filter,
      { $set: { status: "sent", sentTime: now, snoozedUntil: null }, $push: { sendLog: now } },
      { new: true }
    ).lean();
    if (!taken) {
      // Another run took it first: give the place back.
      await notificationSettingsModel.releaseSend(workspaceId, { day });
      continue;
    }
    // What it was before and the day it was counted on, so unclaim() can put it back exactly.
    claimed.push({ ...withId(taken), claim: { day, snoozedUntil: o.snoozedUntil || null, sentTime: o.sentTime || null } });
  }
  return claimed;
}

/**
 * Undoes claimDue() for one nudge that couldn't be sent (pass it as
 * claimDue returned it): back to ready, or to snoozed if it was a re-send,
 * and its place under the cap freed. Returns false if it had moved on.
 */
async function unclaim(claimed) {
  const at = claimed.sentTime;
  const before = claimed.claim;
  const restore = before.snoozedUntil
    ? { snoozedUntil: before.snoozedUntil, sentTime: before.sentTime }
    : { status: "ready", sentTime: null };
  const res = await Opportunity.updateOne(
    { _id: claimed.id, status: "sent", sentTime: at },
    { $set: restore, $pull: { sendLog: at } }
  );
  if (res.modifiedCount !== 1) return false;
  // The day it was counted on, even if the business's time zone has changed since.
  await notificationSettingsModel.releaseSend(claimed.workspaceId, { day: before.day });
  return true;
}

module.exports = { claimDue, unclaim, budgetDay };
