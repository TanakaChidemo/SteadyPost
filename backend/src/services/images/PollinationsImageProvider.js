const { BaseImageProvider, ImageProviderError } = require("./BaseImageProvider");

const DEFAULT_BASE_URL = "https://image.pollinations.ai";
const DEFAULT_MODEL = "flux";
const DEFAULT_TIMEOUT_MS = 60000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** Seconds to wait from a rate-limit answer: the Retry-After header or "Retry after 26s" in the body. */
async function retryAfterFrom(response) {
  const header = Number(response.headers.get("retry-after"));
  if (Number.isFinite(header) && header > 0) return Math.ceil(header);
  try {
    const text = typeof response.text === "function" ? await response.text() : "";
    const match = /retry after (\d+)\s*s/i.exec(text);
    if (match) return Number(match[1]);
  } catch {
    // No body to read.
  }
  return null;
}

/**
 * Pollinations.ai (F18 default): free, no signup or key. Anonymous calls are
 * rate-limited and carry a watermark; a token from a free account
 * (POLLINATIONS_API_KEY) raises the limit and drops the watermark.
 */
class PollinationsImageProvider extends BaseImageProvider {
  constructor({
    baseUrl = process.env.POLLINATIONS_BASE_URL || DEFAULT_BASE_URL,
    apiKey = process.env.POLLINATIONS_API_KEY || "",
    model = process.env.POLLINATIONS_MODEL || DEFAULT_MODEL,
    timeoutMs = Number(process.env.POLLINATIONS_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
    fetchImpl = (...args) => fetch(...args),
  } = {}) {
    super("pollinations");
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
  }

  describe() {
    return {
      provider: this.provider,
      label: "Pollinations (FLUX)",
      watermarked: !this.apiKey,
    };
  }

  buildUrl({ prompt, negativePrompt, width, height, seed }) {
    const params = new URLSearchParams({
      width: String(width),
      height: String(height),
      seed: String(seed),
      model: this.model,
      nologo: "true",
      private: "true",
      safe: "true",
    });
    if (negativePrompt) params.set("negative_prompt", negativePrompt);
    return `${this.baseUrl}/prompt/${encodeURIComponent(prompt)}?${params.toString()}`;
  }

  async generateImage({ prompt, negativePrompt = "", width = 1024, height = 1024, seed = 1 }) {
    const url = this.buildUrl({ prompt, negativePrompt, width, height, seed });
    const headers = this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {};

    let response;
    try {
      response = await this.fetchImpl(url, { headers, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (err) {
      const timedOut = err?.name === "TimeoutError" || err?.name === "AbortError";
      this.logger.warn({ err: err?.message }, "Pollinations request failed");
      throw new ImageProviderError(
        timedOut ? "The image service took too long to answer. Try again." : "Couldn't reach the image service. Try again.",
        { status: 504, code: timedOut ? "PROVIDER_TIMEOUT" : "PROVIDER_UNREACHABLE" }
      );
    }

    // Anonymous use is limited (in Dec 2026: one image every 45 seconds per
    // network). Pollinations answers 402 FREE_LIMIT or 429, saying how long to wait.
    if (response.status === 429 || response.status === 402) {
      const retryAfterSeconds = await retryAfterFrom(response);
      throw new ImageProviderError(
        retryAfterSeconds
          ? `The free image service makes one image at a time. The next one can start in ${retryAfterSeconds} seconds.`
          : "The free image service is busy. Wait a few seconds and try again.",
        { status: 429, code: "PROVIDER_RATE_LIMITED", retryAfterSeconds }
      );
    }
    if (!response.ok) {
      this.logger.warn({ status: response.status }, "Pollinations returned an error");
      throw new ImageProviderError("The image service couldn't make this image. Try again.", {
        status: 502,
        code: "PROVIDER_ERROR",
      });
    }

    const mimeType = (response.headers.get("content-type") || "").split(";")[0].trim();
    if (!mimeType.startsWith("image/")) {
      throw new ImageProviderError("The image service didn't send back an image. Try again.", {
        status: 502,
        code: "PROVIDER_BAD_RESPONSE",
      });
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
      throw new ImageProviderError("The image service sent back an unusable image. Try again.", {
        status: 502,
        code: "PROVIDER_BAD_RESPONSE",
      });
    }

    return { buffer, mimeType, model: this.model };
  }
}

module.exports = PollinationsImageProvider;
module.exports.retryAfterFrom = retryAfterFrom;
