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

module.exports = { NotificationSettings, findByWorkspaceId, upsert, create };
