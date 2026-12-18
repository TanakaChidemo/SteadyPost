const { z } = require("zod");
const businessProfileModel = require("../models/businessProfile.model");
const { generateImageVariant, ImageGenerationError } = require("../services/images/imageGeneration.service");
const { ImageProviderError } = require("../services/images/BaseImageProvider");
const { imageProviderRegistry } = require("../services/images/imageProviderRegistry");
const { suggestImagePrompt, IMAGE_SIZES } = require("../services/images/imagePrompt");

const generateSchema = z.object({
  prompt: z.string().max(2000),
  aspectRatio: z.string().max(10).optional(),
  seed: z.number().int().positive().max(2 ** 31 - 1).optional(),
  provider: z.string().max(40).optional(),
});

const suggestSchema = z.object({
  caption: z.string().max(5000).optional(),
});

/** GET /ai/images/providers: what the composer's image panel can offer. */
async function getProviders(req, res) {
  const providers = imageProviderRegistry.listProviders().map((key) => imageProviderRegistry.get(key).describe());
  return res.json({
    defaultProvider: imageProviderRegistry.defaultProvider,
    providers,
    aspectRatios: Object.keys(IMAGE_SIZES),
  });
}

/** POST /ai/images/suggest-prompt: a starting prompt from the caption. */
async function suggestPrompt(req, res) {
  const parsed = suggestSchema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: "caption must be text" });
  const profile = req.workspaceId ? await businessProfileModel.findByWorkspaceId(req.workspaceId) : null;
  const prompt = suggestImagePrompt({
    caption: parsed.data.caption || "",
    businessType: profile?.businessType || "",
    offer: profile?.offer || "",
  });
  return res.json({ prompt });
}

/** POST /ai/images/generate: one image variant. The composer calls it once per variant. */
async function generate(req, res) {
  const parsed = generateSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid request" });
  }
  try {
    const image = await generateImageVariant({
      ...parsed.data,
      workspaceId: req.workspaceId,
      userId: req.user.id,
    });
    return res.status(201).json(image);
  } catch (err) {
    if (err instanceof ImageGenerationError) {
      return res.status(err.status).json({
        error: err.message,
        code: err.code,
        ...(err.guardrails ? { guardrails: err.guardrails } : {}),
      });
    }
    if (err instanceof ImageProviderError) {
      if (err.retryAfterSeconds) res.set("Retry-After", String(err.retryAfterSeconds));
      return res.status(err.status).json({
        error: err.message,
        code: err.code,
        ...(err.retryAfterSeconds ? { retryAfterSeconds: err.retryAfterSeconds } : {}),
      });
    }
    throw err;
  }
}

module.exports = { getProviders, suggestPrompt, generate };
