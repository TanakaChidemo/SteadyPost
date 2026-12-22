const mongoose = require("mongoose");
const { newId, withId } = require("../utils/id");

const draftSnapshotSchema = new mongoose.Schema(
  {
    title: { type: String, default: "" },
    body: { type: String, default: "" },
    hashtags: { type: [String], default: [] },
    predictedScore: { type: Number, default: 0 },
    normalizedScore: { type: Number, default: 0 },
    modelVersion: { type: String, default: "" },
    provider: { type: String, default: "" },
  },
  { _id: false }
);

const feedbackComparisonSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => newId("fbc") },
    workspaceId: { type: String, required: true, index: true, ref: "Workspace" },
    userId: { type: String, required: true, ref: "User" },
    topic: { type: String, required: true, trim: true },
    channel: { type: String, required: true },
    tone: { type: String, default: "casual" },
    // Randomized blind assignment: maps "A" and "B" to "baseline" | "loop_informed"
    blindMapping: {
      A: { type: String, enum: ["baseline", "loop_informed"], required: true },
      B: { type: String, enum: ["baseline", "loop_informed"], required: true },
    },
    draftA: { type: draftSnapshotSchema, required: true },
    draftB: { type: draftSnapshotSchema, required: true },
    winner: { type: String, enum: ["A", "B", "tie", null], default: null },
    winnerStrategy: { type: String, enum: ["baseline", "loop_informed", "tie", null], default: null },
    notes: { type: String, default: "" },
    revealed: { type: Boolean, default: false },
    votedAt: { type: Date, default: null },
    performanceContextSnapshot: {
      sampleCount: { type: Number, default: 0 },
      avgScore: { type: Number, default: 0 },
      topScore: { type: Number, default: 0 },
      bottomScore: { type: Number, default: 0 },
      usesSimulatedHistory: { type: Boolean, default: false },
    },
    linkedBaselinePostId: { type: String, default: null, ref: "Post" },
    linkedLoopPostId: { type: String, default: null, ref: "Post" },
  },
  { timestamps: true }
);

feedbackComparisonSchema.index({ workspaceId: 1, createdAt: -1 });

const FeedbackComparison =
  mongoose.models.FeedbackComparison ||
  mongoose.model("FeedbackComparison", feedbackComparisonSchema);

async function create(data) {
  const doc = await FeedbackComparison.create(data);
  return withId(doc.toObject());
}

async function findByIdForWorkspace(id, workspaceId) {
  if (!id || !workspaceId) return null;
  return withId(await FeedbackComparison.findOne({ _id: id, workspaceId }).lean());
}

async function findByWorkspaceId(workspaceId, { limit = 25 } = {}) {
  const docs = await FeedbackComparison.find({ workspaceId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();
  return docs.map(withId);
}

async function updateById(id, updates) {
  return withId(await FeedbackComparison.findByIdAndUpdate(id, updates, { new: true }).lean());
}

async function voteIfUnrevealed(id, workspaceId, updates) {
  return withId(
    await FeedbackComparison.findOneAndUpdate(
      { _id: id, workspaceId, revealed: false },
      updates,
      { new: true }
    ).lean()
  );
}

module.exports = {
  FeedbackComparison,
  create,
  findByIdForWorkspace,
  findByWorkspaceId,
  updateById,
  voteIfUnrevealed,
};
