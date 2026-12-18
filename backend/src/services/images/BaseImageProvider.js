const logger = require("../../config/logger");

/**
 * Base interface for image generation providers (F18, #09).
 *
 * The composer and the approval flow only ever talk to this interface, so a
 * provider (Pollinations today, a bring-your-own model in #11) can be swapped
 * without touching either. Mirrors llm/BaseLlmAdapter and publishers/BaseAdapter.
 */
class BaseImageProvider {
  constructor(provider = "base") {
    if (!provider) {
      throw new Error("BaseImageProvider requires a provider identifier");
    }
    this.provider = provider;
    this.logger = logger.child ? logger.child({ imageProvider: provider }) : logger;
  }

  /**
   * Generate one image.
   * @param {Object} _params - { prompt, negativePrompt, width, height, seed }
   * @returns {Promise<{ buffer: Buffer, mimeType: string, model: string }>}
   */
  async generateImage(_params) {
    throw new Error(`generateImage() not implemented for image provider: ${this.provider}`);
  }

  /** What the composer can say about this provider (name, watermark, etc.). */
  describe() {
    return { provider: this.provider, label: this.provider, watermarked: false };
  }
}

/** Raised when a provider fails, with a status the API can pass on. */
class ImageProviderError extends Error {
  constructor(message, { status = 502, code = "PROVIDER_ERROR", retryAfterSeconds = null } = {}) {
    super(message);
    this.name = "ImageProviderError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

module.exports = { BaseImageProvider, ImageProviderError };
