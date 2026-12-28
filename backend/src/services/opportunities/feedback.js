/**
 * Learning from responses (F11, #24.3): an owner's response to an
 * opportunity moves that trigger type's weight for the workspace, by the
 * rule in scoring.js ("Not relevant" ×0.8 down to 0.2; approved +0.05 up to 1).
 *
 * Applied once per change of response: answering "Not relevant" twice counts
 * once, and changing an answer counts the new one. Used by the app's respond
 * endpoint now and by #24.4's buttons.
 */
const opportunityModel = require("../../models/opportunity.model");
const notificationSettingsModel = require("../../models/notificationSettings.model");
const { withId } = require("../../utils/id");
const scoring = require("./scoring");

const RULE = {
  defaultWeight: scoring.DEFAULT_WEIGHT,
  floor: scoring.WEIGHT_FLOOR,
  ceiling: scoring.WEIGHT_CEILING,
  notRelevantFactor: scoring.NOT_RELEVANT_FACTOR,
  approvedStep: scoring.APPROVED_STEP,
};

/**
 * Records the response on the workspace's opportunity and applies the
 * feedback rule if the response changed. Returns { opportunity, weight }
 * (weight: the trigger type's new weight, or null if it didn't move), or
 * null if there's no such opportunity in the workspace.
 */
async function recordResponse(workspaceId, opportunityId, { response, feedbackNote, linkedDraftId } = {}) {
  const updates = { ownerResponse: response, responseTime: new Date() };
  if (feedbackNote) updates.feedbackNote = feedbackNote;
  if (linkedDraftId) updates.linkedDraftId = linkedDraftId;

  // Only the update that actually changes the response gets the previous one back, so only it applies feedback.
  const before = await opportunityModel.Opportunity.findOneAndUpdate(
    { _id: opportunityId, workspaceId, ownerResponse: { $ne: response } },
    { $set: updates },
    { new: false, runValidators: true }
  ).lean();

  let weight = null;
  if (before) {
    weight = await notificationSettingsModel.applyTriggerFeedback(workspaceId, before.triggerType, response, RULE);
  } else {
    // Same response again (or no such opportunity): keep the note and time, nothing to learn.
    const same = await opportunityModel.Opportunity.findOneAndUpdate({ _id: opportunityId, workspaceId }, { $set: updates }).lean();
    if (!same) return null;
  }
  const opportunity = withId(await opportunityModel.Opportunity.findById(opportunityId).lean());
  return { opportunity, weight };
}

module.exports = { recordResponse, RULE };
