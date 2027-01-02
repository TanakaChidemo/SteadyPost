const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const {
  BaseMediaStore,
  MediaValidationError,
  validateDescriptor,
  buildObjectKey,
  normalizeContentType,
} = require("./BaseMediaStore");

const DEFAULT_UPLOADS_DIR = path.resolve(__dirname, "../../../uploads");
const DEFAULT_SIGNED_URL_TTL_SECONDS = 300;

function signPayload(encoded, secret) {
  return crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
}

/**
 * Local disk fallback media store for development and offline tests when
 * GCS_MEDIA_BUCKET is not configured. Implements the same pre-signed PUT
 * contract as GcsMediaStore so the frontend has a single upload flow.
 */
class LocalMediaStore extends BaseMediaStore {
  constructor({
    uploadsDir = process.env.LOCAL_MEDIA_DIR || DEFAULT_UPLOADS_DIR,
    signingSecret = process.env.JWT_ACCESS_SECRET || "changeme_access_secret",
    signedUrlTtlSeconds = DEFAULT_SIGNED_URL_TTL_SECONDS,
  } = {}) {
    super("local");
    this.uploadsDir = path.resolve(uploadsDir);
    this.signingSecret = signingSecret;
    this.signedUrlTtlSeconds = signedUrlTtlSeconds;
  }

  isCloudConfigured() {
    return false;
  }

  _resolveSafePath(key) {
    const cleanKey = String(key || "").replace(/^\/+/, "");
    if (!cleanKey.startsWith("media/") || cleanKey.includes("..")) {
      throw new MediaValidationError(400, "INVALID_MEDIA_KEY", "Invalid media key.");
    }
    const target = path.resolve(this.uploadsDir, cleanKey);
    if (!target.startsWith(this.uploadsDir + path.sep)) {
      throw new MediaValidationError(400, "INVALID_MEDIA_KEY", "Invalid media key.");
    }
    return target;
  }

  _createToken(payload) {
    const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
    const sig = signPayload(encoded, this.signingSecret);
    return `${encoded}.${sig}`;
  }

  verifyUploadToken(token) {
    if (!token || typeof token !== "string" || !token.includes(".")) {
      throw new MediaValidationError(401, "INVALID_UPLOAD_TOKEN", "Invalid upload token.");
    }
    const [encoded, sig] = token.split(".");
    const expected = signPayload(encoded, this.signingSecret);
    const sigBuf = Buffer.from(sig || "");
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      throw new MediaValidationError(401, "INVALID_UPLOAD_TOKEN", "Invalid upload token.");
    }
    let payload;
    try {
      payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    } catch {
      throw new MediaValidationError(401, "INVALID_UPLOAD_TOKEN", "Malformed upload token.");
    }
    if (!payload.exp || Date.now() > payload.exp) {
      throw new MediaValidationError(401, "EXPIRED_UPLOAD_TOKEN", "Upload URL has expired.");
    }
    return payload;
  }

  async createSignedUploadUrl({ workspaceId, filename, contentType, size, baseUrl }) {
    const validated = validateDescriptor({ filename, contentType, size });
    const key = buildObjectKey(workspaceId, validated.contentType);
    const origin = String(baseUrl || process.env.BACKEND_URL || "http://localhost:4000").replace(/\/+$/, "");
    const token = this._createToken({
      key,
      workspaceId,
      contentType: validated.contentType,
      maxSize: validated.maxSize,
      exp: Date.now() + this.signedUrlTtlSeconds * 1000,
    });

    return {
      uploadUrl: `${origin}/api/v1/content/media/local-upload?token=${encodeURIComponent(token)}`,
      publicUrl: `${origin}/${key}`,
      key,
      contentType: validated.contentType,
      headers: {
        "Content-Type": validated.contentType,
      },
      provider: this.provider,
    };
  }

  async saveLocalObject(key, buffer) {
    const filePath = this._resolveSafePath(key);
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    await fs.promises.writeFile(filePath, buffer);
    return filePath;
  }

  async uploadBuffer({ workspaceId, buffer, contentType, filename = "asset", baseUrl }) {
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
    await this.saveLocalObject(key, buffer);
    const origin = String(baseUrl || process.env.BACKEND_URL || "http://localhost:4000").replace(/\/+$/, "");

    return {
      key,
      publicUrl: `${origin}/${key}`,
      contentType: validated.contentType,
      size: buffer.length,
      provider: this.provider,
    };
  }
}

module.exports = LocalMediaStore;
