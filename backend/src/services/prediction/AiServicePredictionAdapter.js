const BasePredictionAdapter = require("./BasePredictionAdapter");

/**
 * Default F06 prediction adapter communicating with SteadyPost's Python AI
 * microservice (/predict/engagement and /predict/evaluate).
 */
class AiServicePredictionAdapter extends BasePredictionAdapter {
  constructor({ baseUrl = null } = {}) {
    super("ai-service-predictor");
    this.baseUrl = baseUrl;
  }

  getBaseUrl() {
    return this.baseUrl || process.env.AI_SERVICE_URL || "http://localhost:5001";
  }

  async _postJson(path, body, { timeoutMs = 8000, reason = "AI prediction service unavailable" } = {}) {
    let timeoutId;
    try {
      const controller = new AbortController();
      timeoutId = setTimeout(() => controller.abort(), timeoutMs);

      const response = await fetch(`${this.getBaseUrl()}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (response && response.ok) {
        return await response.json();
      }
    } catch (err) {
      if (this.logger && typeof this.logger.warn === "function") {
        this.logger.warn({ err: err.message, path }, reason);
      }
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }

    return null;
  }

  async predictEngagement(params) {
    const timeoutMs = Number.parseInt(process.env.AI_PREDICT_TIMEOUT_MS, 10) || 2500;
    return this._postJson("/predict/engagement", params, {
      timeoutMs,
      reason: "AI service prediction unavailable, falling back to local predictor",
    });
  }

  async evaluateHistory(params) {
    const timeoutMs = Number.parseInt(process.env.AI_PREDICT_TIMEOUT_MS, 10) || 12000;
    return this._postJson("/predict/evaluate", params, {
      timeoutMs,
      reason: "AI service evaluation unavailable, falling back to local evaluator",
    });
  }

  async healthCheck() {
    let timeoutId;
    try {
      const controller = new AbortController();
      timeoutId = setTimeout(() => controller.abort(), 2000);
      const res = await fetch(`${this.getBaseUrl()}/health`, { signal: controller.signal });
      return Boolean(res && res.ok);
    } catch {
      return false;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }
}

module.exports = AiServicePredictionAdapter;
