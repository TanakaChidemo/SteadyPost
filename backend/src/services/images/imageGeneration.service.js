const crypto = require("crypto");
const guardrailsService = require("../guardrails/guardrailsService");
const generatedImageModel = require("../../models/generatedImage.model");
const { imageProviderRegistry } = require("./imageProviderRegistry");
const { sizeForAspectRatio, MAX_PROMPT_LENGTH } = require("./imagePrompt");
const { getMediaStore } = require("../media/mediaStoreRegistry");

const MIN_PROMPT_LENGTH = 3;

class ImageGenerationError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = "ImageGenerationError";
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}

function randomSeed() {
  return crypto.randomInt(1, 2 ** 31 - 1);
}

/**
 * Generate one image variant for the composer (F18).
 *
 * The prompt goes through the same image guardrails as everywhere else before
 * any provider is called; a blocked prompt never reaches the provider. The
 * image comes back as a data URL, the same form as an uploaded file, and its
 * prompt is recorded so the post's guardrail audit can check it again later.
 */
async function generateImageVariant({
  prompt,
  aspectRatio = "1:1",
  seed,
  provider,
  workspaceId,
  userId,
} = {}) {
  const text = String(prompt || "").trim();
  if (text.length < MIN_PROMPT_LENGTH) {
    throw new ImageGenerationError(400, "PROMPT_REQUIRED", "Describe the image you want first.");
  }
  if (text.length > MAX_PROMPT_LENGTH) {
    throw new ImageGenerationError(
      400,
      "PROMPT_TOO_LONG",
      `Keep the description under ${MAX_PROMPT_LENGTH} characters.`
    );
  }
  if (provider && !imageProviderRegistry.has(provider)) {
    throw new ImageGenerationError(
      400,
      "UNKNOWN_PROVIDER",
      `Unsupported image provider: '${provider}'. Supported: ${imageProviderRegistry.listProviders().join(", ")}`
    );
  }

  const audit = await guardrailsService.auditImagePrompt({ prompt: text, aspectRatio, workspaceId });
  if (!audit.passed) {
    throw new ImageGenerationError(
      422,
      "GUARDRAILS_BLOCKED",
      "This description breaks the business's brand guardrails, so no image was made.",
      { guardrails: audit }
    );
  }

  const adapter = imageProviderRegistry.get(provider);
  const { width, height } = sizeForAspectRatio(audit.aspectRatio);
  const effectiveSeed = Number.isInteger(seed) && seed > 0 ? seed : randomSeed();

  const { buffer, mimeType, model } = await adapter.generateImage({
    prompt: audit.safePrompt,
    negativePrompt: audit.negativePrompt,
    width,
    height,
    seed: effectiveSeed,
  });

  const mediaStore = getMediaStore();
  let url;
  if (mediaStore.isCloudConfigured() && workspaceId) {
    const uploaded = await mediaStore.uploadBuffer({
      workspaceId,
      buffer,
      contentType: mimeType,
      filename: `ai-${effectiveSeed}`,
    });
    url = uploaded.publicUrl;
  } else {
    url = `data:${mimeType};base64,${buffer.toString("base64")}`;
  }
  const guardrails = {
    evaluatedAt: new Date().toISOString(),
    passed: audit.passed,
    violations: audit.violations,
    warnings: audit.warnings,
  };

  const record = await generatedImageModel.create({
    workspaceId,
    userId,
    hash: generatedImageModel.hashMediaUrl(url),
    prompt: text,
    aspectRatio: audit.aspectRatio,
    width,
    height,
    seed: effectiveSeed,
    provider: adapter.provider,
    model: model || "",
    guardrails,
  });

  return {
    id: record.id,
    url,
    prompt: text,
    aspectRatio: audit.aspectRatio,
    width,
    height,
    seed: effectiveSeed,
    provider: adapter.provider,
    model: model || "",
    watermarked: !!adapter.describe().watermarked,
    guardrails,
  };
}

module.exports = { generateImageVariant, ImageGenerationError, MIN_PROMPT_LENGTH };
