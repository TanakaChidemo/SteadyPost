const AiServicePredictionAdapter = require("./AiServicePredictionAdapter");

const DEFAULT_ADAPTER_KEY = "ai-service-predictor";
const registry = new Map();

function registerDefaults() {
  registry.set(DEFAULT_ADAPTER_KEY, new AiServicePredictionAdapter());
}

registerDefaults();

function getPredictionAdapter(name = DEFAULT_ADAPTER_KEY) {
  const key = String(name || DEFAULT_ADAPTER_KEY).trim().toLowerCase();
  if (registry.has(key)) {
    return registry.get(key);
  }
  return registry.get(DEFAULT_ADAPTER_KEY);
}

function registerPredictionAdapter(name, adapter) {
  if (!name || !adapter) {
    throw new Error("registerPredictionAdapter requires a name and an adapter instance");
  }
  registry.set(String(name).trim().toLowerCase(), adapter);
}

function resetPredictionAdapters() {
  registry.clear();
  registerDefaults();
}

module.exports = {
  DEFAULT_ADAPTER_KEY,
  getPredictionAdapter,
  registerPredictionAdapter,
  resetPredictionAdapters,
};
