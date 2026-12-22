const mongoose = require("mongoose");
const { newId, withId } = require("../utils/id");

const businessProfileSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => newId("bp") },
    workspaceId: { type: String, required: true, unique: true, ref: "Workspace", index: true },
    businessType: { type: String, default: "" },
    websiteUrl: { type: String, default: "", trim: true },
    offer: { type: String, default: "" },
    audience: { type: String, default: "" },
    location: {
      city: { type: String, default: "" },
      region: { type: String, default: "" },
      country: { type: String, default: "" },
      serviceArea: { type: String, default: "" },
    },
    // Customer-facing contact defaults used by Smart Link landing pages (F25):
    // click-to-Telegram (`telegram` username), click-to-call (`phone`), and `email`.
    contact: {
      email: { type: String, default: "", trim: true },
      phone: { type: String, default: "", trim: true },
      telegram: { type: String, default: "", trim: true },
    },
    tone: { type: [String], default: [] },
    goals: { type: [String], default: [] },
    activeChannels: { type: [String], default: [] },
    guardrails: {
      bannedClaims: { type: [String], default: [] },
      requiredDisclosures: { type: [String], default: [] },
      toneStrictness: { type: String, enum: ["strict", "moderate", "relaxed"], default: "moderate" },
      bannedKeywords: { type: [String], default: [] },
      sensitivityLevel: { type: String, enum: ["conservative", "standard", "relaxed"], default: "standard" },
    },
    // Set when the onboarding wizard is finished (#04). Null means the
    // workspace still needs onboarding; see isOnboardingComplete.
    onboardingCompletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

const BusinessProfile = mongoose.models.BusinessProfile || mongoose.model("BusinessProfile", businessProfileSchema);

async function findByWorkspaceId(workspaceId) {
  return withId(await BusinessProfile.findOne({ workspaceId }).lean());
}

async function find(query = {}) {
  const docs = await BusinessProfile.find(query).lean();
  return docs.map(withId);
}

async function upsert(workspaceId, profileData) {
  const { guardrails, contact, ...rest } = profileData || {};
  const setPayload = { ...rest };

  if (guardrails && typeof guardrails === "object") {
    for (const [key, value] of Object.entries(guardrails)) {
      if (value !== undefined) {
        setPayload[`guardrails.${key}`] = value;
      }
    }
  }

  if (contact && typeof contact === "object") {
    for (const [key, value] of Object.entries(contact)) {
      if (value !== undefined) {
        setPayload[`contact.${key}`] = value;
      }
    }
  }

  const updated = await BusinessProfile.findOneAndUpdate(
    { workspaceId },
    { $set: setPayload },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  ).lean();
  return withId(updated);
}

// Profiles filled in before the wizard existed have no onboardingCompletedAt,
// but someone already described the business, so don't send them through
// onboarding again.
function isOnboardingComplete(profile) {
  if (!profile) return false;
  return Boolean(profile.onboardingCompletedAt || (profile.offer && profile.audience));
}

async function create(data) {
  const doc = await BusinessProfile.create(data);
  return withId(doc.toObject());
}

module.exports = { BusinessProfile, findByWorkspaceId, find, upsert, create, isOnboardingComplete };
