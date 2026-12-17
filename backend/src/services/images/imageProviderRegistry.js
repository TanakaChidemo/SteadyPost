const PollinationsImageProvider = require("./PollinationsImageProvider");
const logger = require("../../config/logger");

/**
 * Registry of image providers (F18). #11 (bring-your-own image model) registers
 * its own provider here; nothing else needs to change.
 */
class ImageProviderRegistry {
  constructor() {
    this.providers = new Map();
    this.defaultProvider = "pollinations";
    this.initDefaults();
  }

  initDefaults() {
    this.register("pollinations", new PollinationsImageProvider());
    const configured = (process.env.IMAGE_PROVIDER || "").toLowerCase().trim();
    this.defaultProvider = configured && this.providers.has(configured) ? configured : "pollinations";
  }

  register(provider, adapter) {
    if (!provider || typeof provider !== "string") {
      throw new Error("Image provider identifier must be a non-empty string");
    }
    const key = provider.toLowerCase().trim();
    this.providers.set(key, adapter);
    logger.debug({ imageProvider: key }, "Registered image provider");
  }

  setDefault(provider) {
    const key = String(provider || "").toLowerCase().trim();
    if (!this.providers.has(key)) {
      throw new Error(`Cannot set default image provider '${provider}' because it is not registered`);
    }
    this.defaultProvider = key;
  }

  get(provider) {
    const key = String(provider || this.defaultProvider).toLowerCase().trim();
    const adapter = this.providers.get(key);
    if (!adapter) {
      throw new Error(
        `Unsupported image provider: ${provider || key}. Registered providers: ${this.listProviders().join(", ")}`
      );
    }
    return adapter;
  }

  has(provider) {
    return !!provider && this.providers.has(String(provider).toLowerCase().trim());
  }

  listProviders() {
    return Array.from(this.providers.keys());
  }

  resetDefaults() {
    this.providers.clear();
    this.initDefaults();
  }
}

const imageProviderRegistry = new ImageProviderRegistry();

module.exports = {
  ImageProviderRegistry,
  imageProviderRegistry,
  getImageProvider: (provider) => imageProviderRegistry.get(provider),
};
