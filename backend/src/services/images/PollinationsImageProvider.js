const { BaseImageProvider, ImageProviderError } = require("./BaseImageProvider");

// Free, keyless service: one image every 45 seconds per network, watermarked.
const DEFAULT_FREE_URL = "https://image.pollinations.ai";
// Keyed service: needs a secret key (sk_...), charged to the account's pollen.
const DEFAULT_KEYED_URL = "https://gen.pollinations.ai";
const DEFAULT_MODEL = "flux";
const DEFAULT_TIMEOUT_MS = 60000;
// Kept small enough that a post with 4 generated images fits the JSON body
// limit in app.js. FLUX images are usually 100–300 KB.
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;

/** The body of an error answer as text, or "" if there's none. */
async function errorText(response) {
  try {
    return typeof response.text === "function" ? await response.text() : "";
  } catch {
    return "";
  }
}

/** Seconds to wait from a rate-limit answer: the Retry-After header or "Retry after 26s" in the body. */
function retryAfterFrom(response, text = "") {
  const header = Number(response.headers.get("retry-after"));
  if (Number.isFinite(header) && header > 0) return Math.ceil(header);
  const match = /retry after (\d+)\s*s/i.exec(text || "");
  return match ? Number(match[1]) : null;
}

/**
 * Pollinations.ai (F18 default). With no key it uses the free service
 * (image.pollinations.ai): one image every 45 seconds per network, with a
 * watermark. With a secret key (POLLINATIONS_API_KEY, sk_...) it uses
 * gen.pollinations.ai/image, the chosen model, no watermark, charged to the
 * account's pollen balance.
 */
class PollinationsImageProvider extends BaseImageProvider {
  constructor({
    baseUrl = process.env.POLLINATIONS_BASE_URL || DEFAULT_FREE_URL,
    keyedBaseUrl = process.env.POLLINATIONS_GEN_URL || DEFAULT_KEYED_URL,
    apiKey = (process.env.POLLINATIONS_API_KEY || "").trim(),
    model = process.env.POLLINATIONS_MODEL || DEFAULT_MODEL,
    timeoutMs = Number(process.env.POLLINATIONS_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
    fetchImpl = (...args) => fetch(...args),
  } = {}) {
    super("pollinations");
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.keyedBaseUrl = keyedBaseUrl.replace(/\/+$/, "");
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
  }

  describe() {
    return {
      provider: this.provider,
      label: this.apiKey ? "Pollinations (FLUX)" : "Pollinations (free)",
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
      safe: "true",
    });
    if (negativePrompt) params.set("negative_prompt", negativePrompt);
    // The prompt is part of the address: a "/" would become %2F, which some
    // proxies reject, so it's sent as "-" ("24/7" becomes "24-7").
    const path = encodeURIComponent(String(prompt).replace(/[\\/]+/g, "-"));
    if (this.apiKey) return `${this.keyedBaseUrl}/image/${path}?${params.toString()}`;
    params.set("private", "true");
    return `${this.baseUrl}/prompt/${path}?${params.toString()}`;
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

    // A key limited to Quest pollen is refused with QUEST_POLLEN_* once that
    // balance can't pay for the image: that's running out of credit, not a bad key.
    if (response.status === 401 || response.status === 403) {
      const text = await errorText(response);
      if (/QUEST_POLLEN/i.test(text)) {
        this.logger.warn({ status: response.status }, "Pollinations key's Quest pollen can't pay for the image");
        throw new ImageProviderError(
          "The image service account has run out of credit. Ask whoever runs SteadyPost to top it up.",
          { status: 502, code: "PROVIDER_NO_CREDIT" }
        );
      }
      this.logger.warn({ status: response.status }, "Pollinations refused the API key");
      throw new ImageProviderError(
        "The image service didn't accept SteadyPost's key. Ask whoever runs SteadyPost to check POLLINATIONS_API_KEY.",
        { status: 502, code: "PROVIDER_AUTH" }
      );
    }

    // Free use is limited (Dec 2026: one image every 45 seconds per network):
    // Pollinations answers 402 FREE_LIMIT or 429 and says how long to wait.
    // With a key, a 402 means the account's pollen has run out.
    if (response.status === 429 || response.status === 402) {
      const text = await errorText(response);
      if (response.status === 402 && this.apiKey && !/FREE_LIMIT/i.test(text)) {
        this.logger.warn("Pollinations account is out of pollen");
        throw new ImageProviderError(
          "The image service account has run out of credit. Ask whoever runs SteadyPost to top it up.",
          { status: 502, code: "PROVIDER_NO_CREDIT" }
        );
      }
      const retryAfterSeconds = retryAfterFrom(response, text);
      throw new ImageProviderError(
        retryAfterSeconds
          ? `The free image service makes one image at a time. The next one can start in ${retryAfterSeconds} seconds.`
          : "The image service is busy. Wait a few seconds and try again.",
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
