const { z } = require("zod");
const predictionService = require("../services/prediction/predictionService");
const predictionRecordModel = require("../models/predictionRecord.model");

const scoreRequestSchema = z.object({
  postId: z.string().optional().nullable(),
  channel: z.string().optional().nullable(),
  body: z.string().max(10000).optional(),
  mediaUrls: z.array(z.string()).optional(),
  hashtags: z.array(z.string()).optional(),
  scheduledAt: z.string().datetime().optional().nullable(),
  timezone: z.string().max(100).optional(),
  origin: z.enum(["manual", "campaign", "opportunity"]).optional(),
  gbpOptions: z.record(z.any()).optional().nullable(),
  aiMetadata: z.record(z.any()).optional(),
  persist: z.boolean().optional(),
  includeSimulated: z.boolean().optional(),
  includeRecommendations: z.boolean().optional(),
  modelVersion: z.string().max(64).optional().nullable(),
});

const evaluateRequestSchema = z.object({
  channel: z.string().optional().nullable(),
  includeSimulated: z.boolean().optional(),
  trainRatio: z.number().min(0.2).max(0.9).optional(),
  timezone: z.string().max(100).optional(),
  modelVersion: z.string().max(64).optional().nullable(),
});

async function score(req, res) {
  const parsed = scoreRequestSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", details: parsed.error.issues });
  }

  const data = parsed.data;
  try {
    const result = await predictionService.scoreDraft({
      workspaceId: req.workspaceId,
      postId: data.postId || null,
      draft: {
        channel: data.channel || undefined,
        body: data.body,
        mediaUrls: data.mediaUrls,
        hashtags: data.hashtags,
        origin: data.origin,
        gbpOptions: data.gbpOptions || undefined,
        aiMetadata: data.aiMetadata,
      },
      channel: data.channel || null,
      scheduledAt: data.scheduledAt,
      timezone: data.timezone || "UTC",
      persist: data.persist !== false,
      includeSimulated: data.includeSimulated,
      includeRecommendations: data.includeRecommendations !== false,
      modelVersion: data.modelVersion || null,
    });
    return res.json(result);
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    throw err;
  }
}

async function scorePost(req, res) {
  const parsed = scoreRequestSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", details: parsed.error.issues });
  }

  const data = parsed.data;
  try {
    const result = await predictionService.scoreDraft({
      workspaceId: req.workspaceId,
      postId: req.params.id,
      draft: {
        ...(data.body !== undefined ? { body: data.body } : {}),
        ...(data.mediaUrls !== undefined ? { mediaUrls: data.mediaUrls } : {}),
        ...(data.hashtags !== undefined ? { hashtags: data.hashtags } : {}),
        ...(data.gbpOptions !== undefined ? { gbpOptions: data.gbpOptions } : {}),
      },
      channel: data.channel || null,
      scheduledAt: data.scheduledAt,
      timezone: data.timezone || "UTC",
      persist: data.persist !== false,
      includeSimulated: data.includeSimulated,
      includeRecommendations: data.includeRecommendations !== false,
      modelVersion: data.modelVersion || null,
    });
    return res.json(result);
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    throw err;
  }
}

async function listHistory(req, res) {
  const { limit = 50, channel, modelVersion, evaluatedOnly } = req.query;
  const items = await predictionRecordModel.findByWorkspaceId(req.workspaceId, {
    limit: Number(limit) || 50,
    channel: channel || undefined,
    modelVersion: modelVersion || undefined,
    evaluatedOnly: evaluatedOnly === "true",
  });
  return res.json({ items, total: items.length });
}

async function getAccuracy(req, res) {
  const { channel, modelVersion } = req.query;
  const summary = await predictionService.getWorkspaceAccuracy(req.workspaceId, {
    channel: channel || undefined,
    modelVersion: modelVersion || undefined,
  });
  return res.json(summary);
}

async function evaluate(req, res) {
  const parsed = evaluateRequestSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", details: parsed.error.issues });
  }

  const data = parsed.data;
  const result = await predictionService.evaluateWorkspaceHistory(req.workspaceId, {
    channel: data.channel || null,
    includeSimulated: data.includeSimulated,
    trainRatio: data.trainRatio ?? 0.7,
    timezone: data.timezone || "UTC",
    modelVersion: data.modelVersion || null,
  });
  return res.json(result);
}

module.exports = {
  score,
  scorePost,
  listHistory,
  getAccuracy,
  evaluate,
};
