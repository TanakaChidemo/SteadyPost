const {
  BaseMediaStore,
  validateDescriptor,
  buildObjectKey,
  normalizeContentType,
} = require("./BaseMediaStore");

const DEFAULT_SIGNED_URL_TTL_SECONDS = 300;

class GcsMediaStore extends BaseMediaStore {
  constructor({
    bucketName = process.env.GCS_MEDIA_BUCKET,
    publicBaseUrl = process.env.GCS_PUBLIC_BASE_URL,
    storageClient = null,
    signedUrlTtlSeconds = DEFAULT_SIGNED_URL_TTL_SECONDS,
  } = {}) {
    super("gcs");
    this.bucketName = String(bucketName || "").trim();
    this.publicBaseUrl = publicBaseUrl ? String(publicBaseUrl).replace(/\/+$/, "") : "";
    this._storageClient = storageClient;
    this.signedUrlTtlSeconds = signedUrlTtlSeconds;
  }

  isCloudConfigured() {
    return Boolean(this.bucketName);
  }

  _getStorage() {
    if (!this._storageClient) {
      // Lazy-loaded so environments/tests without GCS credentials don't initialize ADC at import time.
      const { Storage } = require("@google-cloud/storage");
      this._storageClient = new Storage();
    }
    return this._storageClient;
  }

  _getBucket() {
    if (!this.bucketName) {
      throw new Error("GCS_MEDIA_BUCKET is not configured");
    }
    return this._getStorage().bucket(this.bucketName);
  }

  publicUrlForKey(key) {
    const cleanKey = String(key || "").replace(/^\/+/, "");
    if (this.publicBaseUrl) {
      return `${this.publicBaseUrl}/${cleanKey}`;
    }
    return `https://storage.googleapis.com/${encodeURIComponent(this.bucketName)}/${cleanKey}`;
  }

  async createSignedUploadUrl({ workspaceId, filename, contentType, size }) {
    const validated = validateDescriptor({ filename, contentType, size });
    const key = buildObjectKey(workspaceId, validated.contentType);
    const file = this._getBucket().file(key);

    const [uploadUrl] = await file.getSignedUrl({
      version: "v4",
      action: "write",
      expires: Date.now() + this.signedUrlTtlSeconds * 1000,
      contentType: validated.contentType,
    });

    return {
      uploadUrl,
      publicUrl: this.publicUrlForKey(key),
      key,
      contentType: validated.contentType,
      headers: {
        "Content-Type": validated.contentType,
      },
      provider: this.provider,
    };
  }

  async uploadBuffer({ workspaceId, buffer, contentType, filename = "asset" }) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new Error("uploadBuffer requires a non-empty Buffer");
    }
    const normalizedType = normalizeContentType(contentType);
    const validated = validateDescriptor({
      filename,
      contentType: normalizedType,
      size: buffer.length,
    });
    const key = buildObjectKey(workspaceId, validated.contentType);
    const file = this._getBucket().file(key);

    await file.save(buffer, {
      resumable: false,
      contentType: validated.contentType,
      metadata: {
        cacheControl: "public, max-age=31536000",
      },
    });

    return {
      key,
      publicUrl: this.publicUrlForKey(key),
      contentType: validated.contentType,
      size: buffer.length,
      provider: this.provider,
    };
  }
}

module.exports = GcsMediaStore;
