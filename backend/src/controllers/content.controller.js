const { can } = require("../auth/permissions");
const ContentDraft = require("../models/contentDraft.model");
const postModel = require("../models/post.model");
const guardrailsService = require("../services/guardrails/guardrailsService");
const { z } = require("zod");
const { getMediaStore } = require("../services/media/mediaStoreRegistry");
const {
  MediaValidationError,
  MAX_FILES_PER_REQUEST,
  normalizeContentType,
} = require("../services/media/BaseMediaStore");
const LocalMediaStore = require("../services/media/LocalMediaStore");

const uploadUrlRequestSchema = z.object({
  files: z
    .array(
      z.object({
        filename: z.string().min(1).max(255).optional(),
        contentType: z.string().min(1).max(128),
        size: z.number().finite().positive(),
      })
    )
    .min(1, "At least one file descriptor is required")
    .max(MAX_FILES_PER_REQUEST, `At most ${MAX_FILES_PER_REQUEST} files can be uploaded at once`),
});

function resolveRequestBaseUrl(req) {
  if (process.env.BACKEND_URL) {
    return process.env.BACKEND_URL.replace(/\/+$/, "");
  }
  const host = req.get("host");
  if (host) {
    return `${req.protocol}://${host}`;
  }
  return "http://localhost:4000";
}

const draftSchema = z.object({
  title: z.string().min(1, "Title is required"),
  body: z.string().min(1, "Body is required"),
  platforms: z.array(z.string()).optional(),
  mediaUrls: z.array(z.string()).optional(),
  status: z.string().optional(),
  aiMetadata: z.record(z.any()).optional(),
});

async function list(req, res) {
  const drafts = await ContentDraft.find({ ownerId: req.user.id });
  const sorted = [...drafts].sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
  return res.json({ items: sorted.slice(0, 100) });
}

async function create(req, res) {
  const parsed = draftSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid draft payload", details: parsed.error.issues });
  }

  const { title, body, platforms = [], mediaUrls = [], aiMetadata = {} } = parsed.data;
  const effectiveWorkspaceId = req.workspaceId;

  // Guardrail checks (tone, banned claims, disclosures) are currently channel-independent,
  // so auditing against the primary target platform (platforms[0]) is sufficient.
  const guardrails = await guardrailsService.auditDraft({
    content: body,
    channel: platforms[0] || "instagram",
    mediaUrls,
    workspaceId: effectiveWorkspaceId,
  });

  const draft = await ContentDraft.create({
    workspaceId: effectiveWorkspaceId,
    ownerId: req.user.id,
    title,
    body,
    platforms,
    mediaUrls,
    status: "draft",
    aiMetadata: {
      ...aiMetadata,
      guardrails,
    },
    versions: [{ body, editedAt: new Date(), editedBy: req.user.id }],
  });

  return res.status(201).json(draft);
}

async function getById(req, res) {
  const draftId = req.params.id;
  if (!draftId) return res.status(400).json({ error: "Draft ID required" });

  const draft = await ContentDraft.findOne({ _id: draftId, ownerId: req.user.id });
  if (!draft) return res.status(404).json({ error: "Draft not found" });
  return res.json(draft);
}

async function update(req, res) {
  const draftId = req.params.id;
  if (!draftId) return res.status(400).json({ error: "Draft ID required" });

  const draft = await ContentDraft.findOne({ _id: draftId, ownerId: req.user.id });
  if (!draft) return res.status(404).json({ error: "Draft not found" });

  if (req.body.body && req.body.body !== draft.body) {
    draft.versions = draft.versions || [];
    draft.versions.push({
      body: draft.body,
      editedAt: new Date(),
      editedBy: req.user.id,
    });
  }

  draft.title = req.body.title !== undefined ? req.body.title : draft.title;
  draft.body = req.body.body !== undefined ? req.body.body : draft.body;
  draft.platforms = req.body.platforms !== undefined ? req.body.platforms : draft.platforms;
  draft.mediaUrls = req.body.mediaUrls !== undefined ? req.body.mediaUrls : draft.mediaUrls;
  draft.status = req.body.status !== undefined ? req.body.status : draft.status;
  if (req.body.aiMetadata && typeof req.body.aiMetadata === "object") {
    const safeClientAiMetadata = { ...req.body.aiMetadata };
    delete safeClientAiMetadata.guardrails;
    draft.aiMetadata = { ...(draft.aiMetadata || {}), ...safeClientAiMetadata };
  }
  if (
    req.body.body !== undefined ||
    req.body.mediaUrls !== undefined ||
    req.body.platforms !== undefined ||
    !draft.aiMetadata?.guardrails
  ) {
    // Guardrail checks are currently channel-independent, so platforms[0] is sufficient.
    const guardrails = await guardrailsService.auditDraft({
      content: draft.body || "",
      channel: draft.platforms?.[0] || "instagram",
      mediaUrls: draft.mediaUrls || [],
      workspaceId: req.workspaceId || draft.workspaceId || null,
    });
    draft.aiMetadata = { ...(draft.aiMetadata || {}), guardrails };
  }

  await ContentDraft.save(draft);
  return res.json(draft);
}

async function remove(req, res) {
  const draftId = req.params.id;
  if (!draftId) return res.status(400).json({ error: "Draft ID required" });

  const result = await ContentDraft.deleteOne({ _id: draftId, ownerId: req.user.id });
  if (result.deletedCount > 0) {
    return res.status(204).send();
  }

  // Gracefully handle legacy post_ ids. Deleting a post is owner-only (F10).
  if (draftId.startsWith("post_") && can(req.membership?.role, "post.delete")) {
    try {
      const postRes = await postModel.Post.deleteOne({ _id: draftId, authorId: req.user.id });
      if (postRes.deletedCount > 0) {
        return res.status(204).send();
      }
    } catch (e) {
      // ignore
    }
  }

  return res.status(404).json({ error: "Draft not found" });
}

async function listVersions(req, res) {
  const draftId = req.params.id;
  const draft = await ContentDraft.findOne({ _id: draftId, ownerId: req.user.id });
  if (!draft) return res.status(404).json({ error: "Draft not found" });
  return res.json({ versions: draft.versions || [] });
}

async function createMediaUploadUrls(req, res) {
  const parsed = uploadUrlRequestSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid upload request",
      details: parsed.error.issues,
    });
  }

  const mediaStore = getMediaStore();
  const baseUrl = resolveRequestBaseUrl(req);

  try {
    const uploads = await Promise.all(
      parsed.data.files.map((file) =>
        mediaStore.createSignedUploadUrl({
          workspaceId: req.workspaceId,
          filename: file.filename,
          contentType: file.contentType,
          size: file.size,
          baseUrl,
        })
      )
    );

    return res.status(200).json({
      provider: mediaStore.provider,
      uploads,
    });
  } catch (err) {
    if (err instanceof MediaValidationError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    throw err;
  }
}

async function handleLocalMediaUpload(req, res) {
  const mediaStore = getMediaStore();
  const localStore = mediaStore instanceof LocalMediaStore ? mediaStore : new LocalMediaStore();

  try {
    const payload = localStore.verifyUploadToken(req.query.token);
    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || "");
    if (buffer.length === 0) {
      return res.status(400).json({ error: "Empty upload body", code: "EMPTY_BODY" });
    }
    if (buffer.length > payload.maxSize) {
      return res.status(413).json({ error: "Uploaded file exceeds allowed size", code: "FILE_TOO_LARGE" });
    }

    const incomingType = normalizeContentType(req.get("content-type"));
    if (incomingType && incomingType !== payload.contentType) {
      return res.status(400).json({
        error: `Content-Type mismatch: expected ${payload.contentType}`,
        code: "CONTENT_TYPE_MISMATCH",
      });
    }

    await localStore.saveLocalObject(payload.key, buffer);
    return res.status(200).json({ key: payload.key });
  } catch (err) {
    if (err instanceof MediaValidationError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    throw err;
  }
}

async function uploadMedia(req, res) {
  const files = req.files || [];
  if (files.length === 0) {
    return res.status(400).json({ error: "At least one image or video file is required" });
  }

  const mediaStore = getMediaStore();
  const baseUrl = resolveRequestBaseUrl(req);

  try {
    const uploaded = await Promise.all(
      files.map((file) =>
        mediaStore.uploadBuffer({
          workspaceId: req.workspaceId,
          buffer: file.buffer,
          contentType: file.mimetype,
          filename: file.originalname,
          baseUrl,
        })
      )
    );
    const mediaUrls = uploaded.map((item) => item.publicUrl);
    return res.status(200).json({ mediaUrls, count: mediaUrls.length, provider: mediaStore.provider });
  } catch (err) {
    if (err instanceof MediaValidationError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    throw err;
  }
}

module.exports = {
  list,
  create,
  getById,
  update,
  remove,
  listVersions,
  createMediaUploadUrls,
  handleLocalMediaUpload,
  uploadMedia,
};
