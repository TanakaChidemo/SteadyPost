const logger = require("../../config/logger");
const { getLlmAdapter } = require("./llmAdapterRegistry");

const PRIMARY_MODEL_PROVIDERS = ["groq", "openrouter", "gemini"];

const DEFAULT_MODELS = [
  { id: "groq", label: "Groq", model: "openai/gpt-oss-20b", configured: true },
  { id: "openrouter", label: "OpenRouter", model: "openrouter/auto", configured: true },
  { id: "gemini", label: "Google Gemini", model: "gemini-3.5-flash", configured: true },
];

const PROVIDER_LABELS = {
  groq: "Groq",
  openrouter: "OpenRouter",
  gemini: "Google Gemini",
  openai: "OpenAI",
  template: "Template Fallback",
};

const MODEL_CACHE_TTL_MS = 60 * 1000;

class LlmModelRouter {
  constructor() {
    this.memoryCursors = new Map();
    this.modelsCache = new Map(); // adapterProvider -> { models, expiresAt }
    this.redisClient = null;
    this.redisInitAttempted = false;
  }

  _getRedisClient() {
    if (this.redisInitAttempted) return this.redisClient;
    this.redisInitAttempted = true;

    const redisUrl = process.env.REDIS_URL;
    const redisHost = process.env.REDIS_HOST;
    if (!redisUrl && !redisHost) return null;

    try {
      const Redis = require("ioredis");
      const opts = {
        maxRetriesPerRequest: 1,
        connectTimeout: 1000,
        enableOfflineQueue: false,
        lazyConnect: true,
      };
      this.redisClient = redisUrl
        ? new Redis(redisUrl, opts)
        : new Redis({ host: redisHost, port: Number(process.env.REDIS_PORT) || 6379, ...opts });
      this.redisClient.on("error", (err) => {
        logger.debug({ err: err.message }, "Redis round-robin counter error; using in-memory fallback");
      });
    } catch (err) {
      logger.debug({ err: err.message }, "Redis unavailable for model router; using in-memory fallback");
      this.redisClient = null;
    }
    return this.redisClient;
  }

  /**
   * Validate an optional modelProvider value from a request payload.
   * Returns null for omitted / "auto", or one of PRIMARY_MODEL_PROVIDERS.
   * Throws an Error with status=400 on unrecognized values.
   */
  normalizeModelProvider(modelProvider) {
    if (modelProvider === undefined || modelProvider === null) return null;
    if (typeof modelProvider !== "string") {
      const err = new Error(
        `Unsupported modelProvider: '${modelProvider}'. Supported: auto, ${PRIMARY_MODEL_PROVIDERS.join(", ")}`
      );
      err.status = 400;
      throw err;
    }
    const cleaned = modelProvider.trim().toLowerCase();
    if (!cleaned || cleaned === "auto") return null;
    if (!PRIMARY_MODEL_PROVIDERS.includes(cleaned)) {
      const err = new Error(
        `Unsupported modelProvider: '${modelProvider}'. Supported: auto, ${PRIMARY_MODEL_PROVIDERS.join(", ")}`
      );
      err.status = 400;
      throw err;
    }
    return cleaned;
  }

  getProviderLabel(providerId) {
    if (!providerId) return "AI";
    return PROVIDER_LABELS[providerId] || providerId;
  }

  async getAvailableModels(adapterProvider) {
    const adapter = getLlmAdapter(adapterProvider);
    const cacheKey = adapter.provider || "default";
    const now = Date.now();
    const cached = this.modelsCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.models;
    }

    if (typeof adapter.getAvailableModels === "function") {
      const res = await adapter.getAvailableModels();
      if (res && Array.isArray(res.models) && res.models.length > 0) {
        const normalized = PRIMARY_MODEL_PROVIDERS.map((pid) => {
          const found = res.models.find((m) => m && m.id === pid);
          const fallback = DEFAULT_MODELS.find((m) => m.id === pid);
          return found
            ? {
                id: pid,
                label: found.label || fallback.label,
                model: found.model || fallback.model,
                configured: Boolean(found.configured),
              }
            : { ...fallback, configured: false };
        });
        this.modelsCache.set(cacheKey, {
          models: normalized,
          expiresAt: now + MODEL_CACHE_TTL_MS,
        });
        return normalized;
      }
    }

    return DEFAULT_MODELS.map((m) => ({ ...m }));
  }

  _getEligibleOrder(models) {
    const configured = models.filter((m) => m.configured).map((m) => m.id);
    return configured.length > 0 ? configured : [...PRIMARY_MODEL_PROVIDERS];
  }

  _ringAfter(providerId, pool) {
    const idx = pool.indexOf(providerId);
    if (idx === -1) return pool.filter((p) => p !== providerId);
    return [...pool.slice(idx + 1), ...pool.slice(0, idx)];
  }

  async _peekCursor(workspaceKey) {
    const redis = this._getRedisClient();
    if (redis) {
      try {
        if (redis.status === "wait") await redis.connect();
        const raw = await redis.get(`steadypost:llm:rr:${workspaceKey}`);
        const parsed = Number.parseInt(raw, 10);
        if (Number.isFinite(parsed) && parsed >= 0) return parsed;
        return 0;
      } catch {
        // Fall through to memory cursor
      }
    }
    return this.memoryCursors.get(workspaceKey) || 0;
  }

  async _advanceCursor(workspaceKey) {
    const redis = this._getRedisClient();
    if (redis) {
      try {
        if (redis.status === "wait") await redis.connect();
        // INCR returns 1 on the first call, so subtract 1 for 0-based index
        const nextVal = await redis.incr(`steadypost:llm:rr:${workspaceKey}`);
        return Math.max(0, nextVal - 1);
      } catch {
        // Fall through to memory cursor
      }
    }
    const current = this.memoryCursors.get(workspaceKey) || 0;
    this.memoryCursors.set(workspaceKey, current + 1);
    return current;
  }

  /**
   * Read current model availability and which model is up next in round-robin
   * without advancing the cursor.
   */
  async getModelStatus({ workspaceId = "global", adapterProvider } = {}) {
    const key = String(workspaceId || "global");
    const models = await this.getAvailableModels(adapterProvider);
    const eligible = this._getEligibleOrder(models);
    const cursor = await this._peekCursor(key);
    const nextProvider = eligible[cursor % eligible.length];

    return {
      models,
      order: PRIMARY_MODEL_PROVIDERS,
      configuredOrder: eligible,
      nextProvider,
      nextProviderLabel: this.getProviderLabel(nextProvider),
      mode: "round_robin",
    };
  }

  /**
   * Resolve the target modelProvider, ordered fallbackProviders, selectionMode,
   * and upcoming nextProvider for a single AI request.
   * Advances the per-workspace round-robin cursor ONLY in round-robin ("auto") mode.
   */
  async resolveModelSelection({ workspaceId = "global", modelProvider, adapterProvider } = {}) {
    const requested = this.normalizeModelProvider(modelProvider);
    const key = String(workspaceId || "global");
    const models = await this.getAvailableModels(adapterProvider);
    const eligible = this._getEligibleOrder(models);

    if (requested) {
      const cursor = await this._peekCursor(key);
      const nextProvider = eligible[cursor % eligible.length];
      const fallbackProviders = this._ringAfter(requested, eligible);
      return {
        modelProvider: requested,
        requestedProvider: requested,
        fallbackProviders,
        selectionMode: "manual",
        nextProvider,
        nextProviderLabel: this.getProviderLabel(nextProvider),
      };
    }

    const slot = await this._advanceCursor(key);
    const selected = eligible[slot % eligible.length];
    const nextProvider = eligible[(slot + 1) % eligible.length];
    const fallbackProviders = this._ringAfter(selected, eligible);

    return {
      modelProvider: selected,
      requestedProvider: selected,
      fallbackProviders,
      selectionMode: "round_robin",
      nextProvider,
      nextProviderLabel: this.getProviderLabel(nextProvider),
    };
  }

  /** Reset in-memory cursors and caches (for clean test isolation). */
  reset() {
    this.memoryCursors.clear();
    this.modelsCache.clear();
  }

  async close() {
    if (this.redisClient) {
      try {
        await this.redisClient.quit();
      } catch {
        this.redisClient.disconnect();
      }
      this.redisClient = null;
      this.redisInitAttempted = false;
    }
  }
}

const llmModelRouter = new LlmModelRouter();

module.exports = {
  PRIMARY_MODEL_PROVIDERS,
  DEFAULT_MODELS,
  LlmModelRouter,
  llmModelRouter,
};
