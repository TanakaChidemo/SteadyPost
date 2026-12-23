const mongoose = require("mongoose");
const { newId, withId } = require("../utils/id");
const { normalizeChannelFilter } = require("../services/prediction/channelNormalizer");

const predictionRecordSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => newId("pred") },
    workspaceId: { type: String, required: true, index: true, ref: "Workspace" },
    postId: { type: String, required: true, index: true, ref: "Post" },
    channel: { type: String, default: null, index: true },
    modelVersion: { type: String, required: true, index: true },
    inputHash: { type: String, default: null, index: true },
    predictedScore: { type: Number, required: true },
    rawPredictedScore: { type: Number, default: null },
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
predictionRecordSchema.index({ postId: 1, modelVersion: 1, createdAt: -1 });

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
  const normalizedChannel = normalizeChannelFilter(channel);
  if (normalizedChannel) query.channel = normalizedChannel;
  if (modelVersion) query.modelVersion = modelVersion;
  if (evaluatedOnly) query.actualScore = { $ne: null };

  const docs = await PredictionRecord.find(query)
    .sort({ createdAt: -1 })
    .limit(Math.max(1, Math.min(Number(limit) || 100, 500)))
    .lean();
  return docs.map(withId);
}

async function create(data) {
  const payload = {
    ...data,
    ...(data?.channel ? { channel: normalizeChannelFilter(data.channel) } : {}),
  };
  const doc = await PredictionRecord.create(payload);
  return withId(doc.toObject());
}

/**
 * Keeps at most one unevaluated forecast per (postId, modelVersion) so repeated
 * re-scoring of a draft updates its forecast instead of inflating accuracy metrics,
 * while still allowing different model versions on the same post to be compared.
 */
async function upsertForPostAndModelVersion(postId, modelVersion, data) {
  const payload = {
    ...data,
    postId,
    modelVersion,
    ...(data?.channel ? { channel: normalizeChannelFilter(data.channel) } : {}),
  };

  const existing = await PredictionRecord.findOne({
    postId,
    modelVersion,
    actualScore: null,
  }).sort({ createdAt: -1 });

  if (existing) {
    Object.assign(existing, payload);
    await existing.save();
    return withId(existing.toObject());
  }

  return create(payload);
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
  upsertForPostAndModelVersion,
  updateActualScore,
  updateActualScoreForPost,
};
