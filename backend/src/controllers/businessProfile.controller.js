const businessProfileModel = require("../models/businessProfile.model");
const notificationSettingsModel = require("../models/notificationSettings.model");
const workspaceModel = require("../models/workspace.model");
const { profileFieldsSchema } = require("../validation/businessProfile");
const { can, refusalMessage } = require("../auth/permissions");
const { validTimeZone } = require("../services/opportunities/localDate");
const { toMinutes } = require("../services/opportunities/quietHours");

// The profile's name is the workspace's name, so it's read from and saved to
// the workspace.
function toProfileResponse(profile, workspace) {
  return {
    ...profile,
    name: workspace?.name || profile.businessType || "Business Profile",
    onboardingComplete: businessProfileModel.isOnboardingComplete(profile),
  };
}

async function getProfile(req, res) {
  let profile = await businessProfileModel.findByWorkspaceId(req.workspaceId);
  const workspace = await workspaceModel.findById(req.workspaceId);

  if (!profile) {
    profile = await businessProfileModel.create({
      workspaceId: req.workspaceId,
      businessType: "General Venture",
      tone: ["professional"],
      goals: ["brand_awareness"],
    });
  }

  return res.json(toProfileResponse(profile, workspace));
}

async function updateProfile(req, res) {
  const parsed = profileFieldsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", details: parsed.error.issues });
  }

  const { name, onboardingCompleted, ...fields } = parsed.data;
  // The profile's name is the business's name, and renaming the business is the
  // owner's call (workspace.manage), even though editors may edit the rest.
  if (name) {
    const current = await workspaceModel.findById(req.workspaceId);
    if (name !== current?.name) {
      if (!can(req.membership.role, "workspace.manage")) {
        return res.status(403).json({ error: refusalMessage("workspace.manage"), code: "FORBIDDEN" });
      }
      await workspaceModel.updateById(req.workspaceId, { name });
    }
  }
  if (onboardingCompleted) {
    fields.onboardingCompletedAt = new Date();
  }

  const updated = await businessProfileModel.upsert(req.workspaceId, fields);
  const workspace = await workspaceModel.findById(req.workspaceId);

  return res.json(toProfileResponse(updated, workspace));
}

async function getNotificationSettings(req, res) {
  let settings = await notificationSettingsModel.findByWorkspaceId(req.workspaceId);
  if (!settings) {
    settings = await notificationSettingsModel.create({
      workspaceId: req.workspaceId,
      dailyCap: 5,
      channels: { telegram: false, email: false, inApp: true },
    });
  }
  return res.json(settings);
}

async function updateNotificationSettings(req, res) {
  const allowed = ["dailyCap", "quietHours", "sensitivityLevel", "nudgeRecipients", "channels", "postingGapDays"];
  const { postingGapDays } = req.body;
  if (postingGapDays !== undefined && !(Number.isInteger(postingGapDays) && postingGapDays >= 1 && postingGapDays <= 60)) {
    return res.status(400).json({ error: "postingGapDays must be a whole number from 1 to 60" });
  }
  for (const group of ["quietHours", "channels"]) {
    const value = req.body[group];
    if (value !== undefined && !(value && typeof value === "object" && !Array.isArray(value))) {
      return res.status(400).json({ error: `${group} must be an object` });
    }
  }
  // The notification budget (F11, #24.3) relies on these being what they say.
  const { dailyCap } = req.body;
  if (dailyCap !== undefined && !(Number.isInteger(dailyCap) && dailyCap >= 1 && dailyCap <= 50)) {
    return res.status(400).json({ error: "dailyCap must be a whole number from 1 to 50" });
  }
  for (const end of ["start", "end"]) {
    const value = req.body.quietHours?.[end];
    if (value !== undefined && toMinutes(value) === null) {
      return res.status(400).json({ error: `quietHours.${end} must be a 24-hour time, e.g. 22:00` });
    }
  }
  // Opportunity dates and quiet hours are worked out in this zone (F11), so it must be a real IANA zone.
  const timeZone = req.body.quietHours?.timeZone;
  if (timeZone !== undefined && (typeof timeZone !== "string" || validTimeZone(timeZone) !== timeZone)) {
    return res.status(400).json({ error: "quietHours.timeZone must be an IANA time zone, e.g. Africa/Harare" });
  }
  const payload = {};
  for (const key of allowed) {
    if (req.body[key] !== undefined) {
      payload[key] = req.body[key];
    }
  }

  try {
    const updated = await notificationSettingsModel.upsert(req.workspaceId, payload);
    return res.json(updated);
  } catch (err) {
    // A value of the wrong type or out of range (e.g. sensitivityLevel "max") is the caller's mistake, not a 500.
    if (err.name === "ValidationError" || err.name === "CastError") {
      return res.status(400).json({ error: err.message });
    }
    throw err;
  }
}

module.exports = {
  getProfile,
  updateProfile,
  getNotificationSettings,
  updateNotificationSettings,
};
