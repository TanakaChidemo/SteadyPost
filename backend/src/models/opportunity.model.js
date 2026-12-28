const mongoose = require("mongoose");
const { newId, withId } = require("../utils/id");

const OWNER_RESPONSES = ["approved", "edited", "skipped", "snoozed", "not_relevant", "ignored"];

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
      enum: [...OWNER_RESPONSES, null],
      default: null,
      index: true,
    },
    responseTime: { type: Date, default: null },
    // When the draft was opened to edit (#24.4). ownerResponse moves on to "approved" if it's approved after.
    editedAt: { type: Date, default: null },
    feedbackNote: { type: String, default: null },

    // Set by the triggers (F11, #24.2). Opportunities made before #24.2 have none of these.
    // Trigger type + source + date, e.g. "calendar_moment:holiday:christmas_day:2026-12-25".
    // Unique per workspace, so a repeated run never makes the same opportunity twice.
    dedupeKey: { type: String, default: undefined },
    // pending → ready (drafted, screened, scored, chosen; waiting to be sent, #24.3) → sent (#24.4).
    // suppressed: never sent (see suppressedReason). expired: its moment passed first.
    status: {
      type: String,
      enum: ["pending", "ready", "sent", "expired", "suppressed"],
      default: "pending",
      index: true,
    },
    expiresAt: { type: Date, default: null },
    snoozedUntil: { type: Date, default: null },
    targetChannel: { type: String, default: null }, // e.g. "facebook"; null lets #24.3 choose
    recipientUserId: { type: String, default: null, ref: "User" },

    // Drafting, screening and scoring (F11, #24.3).
    // guardrails: a draft the brand-safety checks flagged (sensitivityFlag is set too);
    // low_score: below the workspace's threshold; no_draft: the AI couldn't write one.
    suppressedReason: { type: String, enum: ["guardrails", "low_score", "no_draft", null], default: null },
    // The generated draft, kept even when it isn't used, so a suppression can be looked into.
    draft: {
      type: new mongoose.Schema(
        {
          body: { type: String, default: "" },
          provider: { type: String, default: null },
          model: { type: String, default: null },
          generatedAt: { type: Date, default: null },
          // What the guardrails said: passed, and the categories of anything they flagged.
          guardrails: {
            passed: { type: Boolean, default: null },
            categories: { type: [String], default: [] },
            messages: { type: [String], default: [] },
          },
        },
        { _id: false }
      ),
      default: null,
    },
    draftAttempts: { type: Number, default: 0 },
    // How relevanceScore was worked out (see services/opportunities/scoring.js).
    scoreBreakdown: {
      type: new mongoose.Schema(
        {
          weight: Number,
          fit: Number,
          engagement: Number,
          threshold: Number,
          predictionSource: { type: String, default: null },
          // #19's recommended time for the post, for #24.4 to schedule an Owner's approval at.
          recommendedSlot: { type: Date, default: null },
        },
        { _id: false }
      ),
      default: null,
    },
    // A ready opportunity isn't sent before this: now, or when the quiet hours end.
    sendAfter: { type: Date, default: null },
    // Every time it went out, a snoozed re-send included: each one counts against the daily cap.
    sendLog: { type: [Date], default: [] },
    // An editor submitted the draft: when the owner may be messaged about it (now, or when
    // the quiet hours end). Null once they have been, or when there's nothing to send (#24.4).
    approvalNudgeDue: { type: Date, default: null },
  },
  { timestamps: true }
);

// Only opportunities that have a dedupeKey are checked, so older ones without one don't collide.
opportunitySchema.index(
  { workspaceId: 1, dedupeKey: 1 },
  { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } }
);
opportunitySchema.index({ status: 1, expiresAt: 1 });
opportunitySchema.index({ workspaceId: 1, status: 1, sendAfter: 1 });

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

/** The opportunity, only if it belongs to the workspace. */
async function findByIdForWorkspace(id, workspaceId) {
  return withId(await Opportunity.findOne({ _id: id, workspaceId }).lean());
}

async function create(data) {
  const doc = await Opportunity.create(data);
  return withId(doc.toObject());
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

/** Pending and ready (not yet sent) opportunities whose expiresAt has passed become expired. Returns how many. */
async function expirePending(now = new Date()) {
  const res = await Opportunity.updateMany(
    { status: { $in: ["pending", "ready"] }, expiresAt: { $ne: null, $lte: now } },
    { $set: { status: "expired" } }
  );
  return res.modifiedCount || 0;
}

module.exports = {
  Opportunity,
  OWNER_RESPONSES,
  findByWorkspaceId,
  findById,
  findByIdForWorkspace,
  create,
  createIfNew,
  expirePending,
};
