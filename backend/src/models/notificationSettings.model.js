const mongoose = require("mongoose");
const { newId, withId } = require("../utils/id");

const notificationSettingsSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => newId("notif") },
    workspaceId: { type: String, required: true, unique: true, ref: "Workspace", index: true },
    dailyCap: { type: Number, default: 5 },
    quietHours: {
      enabled: { type: Boolean, default: false },
      start: { type: String, default: "22:00" },
      end: { type: String, default: "08:00" },
      timeZone: { type: String, default: "UTC" },
    },
    sensitivityLevel: { type: String, enum: ["low", "medium", "high"], default: "medium" },
    nudgeRecipients: { type: [String], default: [] },
    // Days without a published post before a posting-gap nudge (F11, #24.2).
    postingGapDays: { type: Number, default: 7, min: 1, max: 60 },
    // Each trigger type's weight in this workspace's relevance score, moved by its
    // feedback (F11, #24.3; the rule is in services/opportunities/scoring.js). 1 until then.
    triggerWeights: {
      calendar_moment: { type: Number, default: 1, min: 0, max: 1 },
      performance_spike: { type: Number, default: 1, min: 0, max: 1 },
      posting_gap: { type: Number, default: 1, min: 0, max: 1 },
    },
    // Nudges sent so far on sendDay (the business's local date), for the daily cap (#24.3).
    sendDay: { type: String, default: null },
    sendsToday: { type: Number, default: 0 },
    channels: {
      telegram: { type: Boolean, default: false },
      // Email notifications aren't built yet, so they start off (#24.1).
      email: { type: Boolean, default: false },
      inApp: { type: Boolean, default: true },
    },
  },
  { timestamps: true }
);

const NotificationSettings =
  mongoose.models.NotificationSettings || mongoose.model("NotificationSettings", notificationSettingsSchema);

async function findByWorkspaceId(workspaceId) {
  return withId(await NotificationSettings.findOne({ workspaceId }).lean());
}

// Nested settings are saved field by field, so a form that sends only some of
// them (e.g. quietHours without timeZone) doesn't wipe the others. Only the
// schema's own fields are saved, and a nested setting that isn't an object
// is ignored rather than replacing the whole group (the controller rejects it).
const NESTED = {
  quietHours: ["enabled", "start", "end", "timeZone"],
  channels: ["telegram", "email", "inApp"],
};
const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

async function upsert(workspaceId, settingsData) {
  const setPayload = {};
  for (const [key, value] of Object.entries(settingsData || {})) {
    if (NESTED[key]) {
      if (!isPlainObject(value)) continue;
      for (const field of NESTED[key]) {
        if (value[field] !== undefined) setPayload[`${key}.${field}`] = value[field];
      }
    } else if (value !== undefined) {
      setPayload[key] = value;
    }
  }
  const updated = await NotificationSettings.findOneAndUpdate(
    { workspaceId },
    { $set: setPayload },
    { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }
  ).lean();
  return withId(updated);
}

async function create(data) {
  const doc = await NotificationSettings.create(data);
  return withId(doc.toObject());
}

/** The workspace's settings, made with the defaults if it has none yet. */
async function ensure(workspaceId) {
  try {
    const doc = await NotificationSettings.findOneAndUpdate(
      { workspaceId },
      { $setOnInsert: { workspaceId } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    ).lean();
    return withId(doc);
  } catch (err) {
    if (err?.code === 11000) return findByWorkspaceId(workspaceId); // a concurrent call made them first
    throw err;
  }
}

/**
 * Takes one of the day's nudges (F11, #24.3): true if `day` (the business's
 * local date, "YYYY-MM-DD") still has room under `cap`, and counts it; false
 * otherwise. One atomic update, so two runs at once can't both take the last one.
 */
async function reserveSend(workspaceId, { day, cap }) {
  if (!(Number.isInteger(cap) && cap > 0)) return false;
  await ensure(workspaceId);
  const updated = await NotificationSettings.findOneAndUpdate(
    { workspaceId, $or: [{ sendDay: { $ne: day } }, { sendsToday: { $lt: cap } }] },
    [
      {
        $set: {
          // Both read the stored values, so a new day starts again at 1.
          sendsToday: { $cond: [{ $eq: ["$sendDay", day] }, { $add: [{ $ifNull: ["$sendsToday", 0] }, 1] }, 1] },
          sendDay: day,
        },
      },
    ],
    { new: true }
  ).lean();
  return Boolean(updated);
}

/** Gives back a nudge reserved on `day` that didn't go out after all. */
async function releaseSend(workspaceId, { day }) {
  await NotificationSettings.updateOne({ workspaceId, sendDay: day, sendsToday: { $gt: 0 } }, { $inc: { sendsToday: -1 } });
}

/**
 * Moves one trigger type's weight by the feedback rule (scoring.js), in one
 * atomic update: "not_relevant" → max(floor, w × factor); "approved" →
 * min(ceiling, w + step). Returns the new weight, or null for any other response.
 */
async function applyTriggerFeedback(workspaceId, triggerType, response, rule) {
  if (!["not_relevant", "approved"].includes(response)) return null;
  if (!Object.keys(notificationSettingsSchema.paths).includes(`triggerWeights.${triggerType}`)) return null;
  await ensure(workspaceId);
  const field = `triggerWeights.${triggerType}`;
  const current = { $ifNull: [`$${field}`, rule.defaultWeight] };
  const next =
    response === "not_relevant"
      ? { $max: [rule.floor, { $multiply: [current, rule.notRelevantFactor] }] }
      : { $min: [rule.ceiling, { $add: [current, rule.approvedStep] }] };
  const updated = await NotificationSettings.findOneAndUpdate(
    { workspaceId },
    [{ $set: { [field]: { $round: [next, 4] } } }],
    { new: true }
  ).lean();
  return updated?.triggerWeights?.[triggerType] ?? null;
}

module.exports = {
  NotificationSettings,
  findByWorkspaceId,
  upsert,
  create,
  ensure,
  reserveSend,
  releaseSend,
  applyTriggerFeedback,
};
