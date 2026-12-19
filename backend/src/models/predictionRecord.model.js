const mongoose = require("mongoose");
const { newId, withId } = require("../utils/id");

const predictionRecordSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => newId("pred") },
    workspaceId: { type: String, required: true, index: true, ref: "Workspace" },
    postId: { type: String, required: true, index: true, ref: "Post" },
    channel: { type: String, default: null, index: true },
    modelVersion: { type: String, required: true, index: true },
    predictedScore: { type: Number, required: true },
    normalizedScore: { type: Number, default: null },
    baselineScore: { type: Number, default: null },
    expectedLiftPct: { type: Number, default: null },
    confidence: { type: String, enum: ["low", "medium", "high"], default: "low" },
    coldStart: { type: Boolean, default: true },
    usesSimulatedHistory: { type: Boolean, default: false },
    recommendedFormat: { type: String, default: null },
    recommendedTimeSlots: { type: mongoose.Schema.Types.Mixed, default: [] },
    drivers: { type: mongoose.Schema.Types.Mixed, default: [] },
    source: { type: String, default: "ai-service" },
    featureSnapshot: { type: mongoose.Schema.Types.Mixed, default: {} },
    actualScore: { type: Number, default: null },
    evaluationDelta: { type: Number, default: null },
    evaluatedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

predictionRecordSchema.index({ workspaceId: 1, modelVersion: 1, createdAt: -1 });

const PredictionRecord =
  mongoose.models.PredictionRecord || mongoose.model("PredictionRecord", predictionRecordSchema);

async function findByPostId(postId) {
  const docs = await PredictionRecord.find({ postId }).sort({ createdAt: -1 }).lean();
  return docs.map(withId);
}

async function getLatestByPostId(postId) {
  return withId(await PredictionRecord.findOne({ postId }).sort({ createdAt: -1 }).lean());
}

async function findByWorkspaceId(
  workspaceId,
  { limit = 100, channel, modelVersion, evaluatedOnly = false } = {}
) {
  const query = { workspaceId };
  if (channel) query.channel = String(channel).toLowerCase();
  if (modelVersion) query.modelVersion = modelVersion;
  if (evaluatedOnly) query.actualScore = { $ne: null };

  const docs = await PredictionRecord.find(query)
    .sort({ createdAt: -1 })
    .limit(Math.max(1, Math.min(Number(limit) || 100, 500)))
    .lean();
  return docs.map(withId);
}

async function create(data) {
  const doc = await PredictionRecord.create(data);
  return withId(doc.toObject());
}

async function updateActualScore(id, actualScore) {
  const record = await PredictionRecord.findById(id);
  if (!record) return null;
  record.actualScore = actualScore;
  record.evaluationDelta = Math.round((actualScore - record.predictedScore) * 10000) / 10000;
  record.evaluatedAt = new Date();
  await record.save();
  return withId(record.toObject());
}

/**
 * Reconciles every PredictionRecord for a post once real/latest PostMetrics arrive,
 * enabling fair comparison across model versions stored for that post.
 */
async function updateActualScoreForPost(postId, actualScore) {
  if (!postId || typeof actualScore !== "number" || Number.isNaN(actualScore)) {
    return 0;
  }
  const records = await PredictionRecord.find({ postId });
  if (!records || records.length === 0) return 0;

  const evaluatedAt = new Date();
  await Promise.all(
    records.map((record) => {
      record.actualScore = actualScore;
      record.evaluationDelta = Math.round((actualScore - record.predictedScore) * 10000) / 10000;
      record.evaluatedAt = evaluatedAt;
      return record.save();
    })
  );
  return records.length;
}

module.exports = {
  PredictionRecord,
  findByPostId,
  getLatestByPostId,
  findByWorkspaceId,
  create,
  updateActualScore,
  updateActualScoreForPost,
};
