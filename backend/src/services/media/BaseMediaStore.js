const crypto = require("crypto");

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_VIDEO_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_FILES_PER_REQUEST = 10;

const MIME_TO_EXT = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
};

class MediaValidationError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "MediaValidationError";
    this.status = status;
    this.code = code;
  }
}

function normalizeContentType(contentType) {
  return String(contentType || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
}

function sanitizeWorkspaceId(workspaceId) {
  const id = String(workspaceId || "").trim();
  if (!id || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) {
    throw new MediaValidationError(400, "INVALID_WORKSPACE", "A valid workspace is required for media uploads.");
  }
  return id;
}

function maxBytesForType(contentType) {
  if (contentType.startsWith("video/")) return MAX_VIDEO_BYTES;
  return MAX_IMAGE_BYTES;
}

function validateDescriptor({ filename, contentType, size } = {}) {
  const normalizedType = normalizeContentType(contentType);
  const ext = MIME_TO_EXT[normalizedType];
  if (!ext) {
    throw new MediaValidationError(
      400,
      "UNSUPPORTED_MEDIA_TYPE",
      `Unsupported media type '${contentType || "unknown"}'. Allowed: JPEG, PNG, WebP, GIF, MP4, MOV.`
    );
  }

  const numericSize = Number(size);
  if (!Number.isFinite(numericSize) || numericSize <= 0) {
    throw new MediaValidationError(400, "INVALID_FILE_SIZE", "File size must be a positive number of bytes.");
  }

  const limit = maxBytesForType(normalizedType);
  if (numericSize > limit) {
    const limitMb = Math.round(limit / (1024 * 1024));
    throw new MediaValidationError(
      400,
      "FILE_TOO_LARGE",
      `${filename || "File"} exceeds the ${limitMb} MB limit for ${normalizedType.startsWith("video/") ? "videos" : "images"}.`
    );
  }

  return { contentType: normalizedType, ext, size: numericSize, maxSize: limit };
}

function buildObjectKey(workspaceId, contentType) {
  const safeWorkspace = sanitizeWorkspaceId(workspaceId);
  const normalizedType = normalizeContentType(contentType);
  const ext = MIME_TO_EXT[normalizedType];
  if (!ext) {
    throw new MediaValidationError(400, "UNSUPPORTED_MEDIA_TYPE", `Unsupported media type '${contentType}'.`);
  }
  const suffix = crypto.randomBytes(8).toString("hex");
  return `media/${safeWorkspace}/${Date.now()}_${suffix}.${ext}`;
}

class BaseMediaStore {
  constructor(provider) {
    if (!provider) throw new Error("BaseMediaStore requires a provider name");
    this.provider = provider;
  }

  /** Whether this store produces publicly reachable cloud HTTPS URLs (e.g. GCS). */
  isCloudConfigured() {
    return false;
  }

  async createSignedUploadUrl() {
    throw new Error(`${this.constructor.name}.createSignedUploadUrl() must be implemented`);
  }

  async uploadBuffer() {
    throw new Error(`${this.constructor.name}.uploadBuffer() must be implemented`);
  }
}

module.exports = {
  BaseMediaStore,
  MediaValidationError,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  MAX_FILES_PER_REQUEST,
  MIME_TO_EXT,
  normalizeContentType,
  sanitizeWorkspaceId,
  maxBytesForType,
  validateDescriptor,
  buildObjectKey,
};
