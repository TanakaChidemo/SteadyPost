const logger = require("../../config/logger");

/**
 * Abstract adapter interface for F06 engagement prediction engines
 * (Python AI microservice, future ML endpoints, or test doubles).
 * Mirrors publishers/BaseAdapter and llm/BaseLlmAdapter.
 */
class BasePredictionAdapter {
  constructor(provider = "base-predictor") {
    if (!provider) {
      throw new Error("BasePredictionAdapter requires a provider identifier");
    }
    this.provider = provider;
    this.logger = logger.child ? logger.child({ predictionProvider: provider }) : logger;
  }

  /**
   * Predict engagement, format, and time slots for a draft given historical posts.
   * Returning null signals the caller to use the deterministic local fallback.
   * @param {Object} _params
   * @returns {Promise<Object|null>}
   */
  async predictEngagement(_params) {
    return null;
  }

  /**
   * Run time-based train/test split and timing evaluation on historical posts.
   * Returning null signals the caller to use local evaluation helpers.
   * @param {Object} _params
   * @returns {Promise<Object|null>}
   */
  async evaluateHistory(_params) {
    return null;
  }

  /**
   * Verify connectivity / readiness for this prediction provider.
   * @returns {Promise<boolean>}
   */
  async healthCheck() {
    return true;
  }
}

module.exports = BasePredictionAdapter;
