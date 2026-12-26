const mongoose = require("mongoose");
const { newId, withId } = require("../utils/id");

const opportunitySchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => newId("opp") },
    workspaceId: { type: String, required: true, index: true, ref: "Workspace" },
    triggerType: { type: String, required: true },
    sourceReference: {
      entityType: { type: String, default: null },
      entityId: { type: String, default: null },
      snippet: { type: String, default: "" },
    },
    relevanceScore: { type: Number, default: 0.0, min: 0.0, max: 1.0 },
    sensitivityFlag: { type: Boolean, default: false },
    linkedDraftId: { type: String, default: null, ref: "Post" },
    sentTime: { type: Date, default: null },
    ownerResponse: {
      type: String,
      enum: ["approved", "edited", "skipped", "snoozed", "not_relevant", "ignored", null],
      default: null,
      index: true,
    },
    responseTime: { type: Date, default: null },
    feedbackNote: { type: String, default: null },

    // Set by the triggers (F11, #24.2). Opportunities made before #24.2 have none of these.
    // Trigger type + source + date, e.g. "calendar_moment:holiday:christmas_day:2026-12-25".
    // Unique per workspace, so a repeated run never makes the same opportunity twice.
    dedupeKey: { type: String, default: undefined },
    status: {
      type: String,
      enum: ["pending", "sent", "expired", "suppressed"],
      default: "pending",
      index: true,
    },
    expiresAt: { type: Date, default: null },
    snoozedUntil: { type: Date, default: null },
    targetChannel: { type: String, default: null }, // e.g. "facebook"; null lets #24.3 choose
    recipientUserId: { type: String, default: null, ref: "User" },
  },
  { timestamps: true }
);

// Only opportunities that have a dedupeKey are checked, so older ones without one don't collide.
opportunitySchema.index(
  { workspaceId: 1, dedupeKey: 1 },
  { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } }
);
opportunitySchema.index({ status: 1, expiresAt: 1 });

const Opportunity = mongoose.models.Opportunity || mongoose.model("Opportunity", opportunitySchema);

async function findByWorkspaceId(workspaceId, { response, limit = 50 } = {}) {
  const query = { workspaceId };
  if (response !== undefined) query.ownerResponse = response;
  const docs = await Opportunity.find(query).sort({ createdAt: -1 }).limit(limit).lean();
  return docs.map(withId);
}

async function findById(id) {
  return withId(await Opportunity.findById(id).lean());
}

async function create(data) {
  const doc = await Opportunity.create(data);
  return withId(doc.toObject());
}

async function recordResponse(id, { response, feedbackNote, linkedDraftId }) {
  const updates = {
    ownerResponse: response,
    responseTime: new Date(),
  };
  if (feedbackNote) updates.feedbackNote = feedbackNote;
  if (linkedDraftId) updates.linkedDraftId = linkedDraftId;

  return withId(await Opportunity.findByIdAndUpdate(id, updates, { new: true }).lean());
}

/**
 * Stores the opportunity unless one with the same workspace and dedupeKey
 * exists. Returns it if it's new, or null if it was already there.
 */
async function createIfNew(data) {
  if (!data.workspaceId || !data.dedupeKey) throw new Error("createIfNew needs workspaceId and dedupeKey");
  try {
    const doc = await Opportunity.create(data);
    return withId(doc.toObject());
  } catch (err) {
    if (err?.code === 11000) return null; // made by an earlier or concurrent run
    throw err;
  }
}

/** Pending opportunities whose expiresAt has passed become expired. Returns how many. */
async function expirePending(now = new Date()) {
  const res = await Opportunity.updateMany(
    { status: "pending", expiresAt: { $ne: null, $lte: now } },
    { $set: { status: "expired" } }
  );
  return res.modifiedCount || 0;
}

module.exports = { Opportunity, findByWorkspaceId, findById, create, createIfNew, expirePending, recordResponse };
