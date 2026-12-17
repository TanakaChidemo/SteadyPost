const crypto = require("crypto");
const mongoose = require("mongoose");
const { newId, withId } = require("../utils/id");

/**
 * An image made by the composer's AI image panel (F18, #09). The image itself
 * lives in the post's mediaUrls; this record keeps the prompt it came from,
 * keyed by a hash of the image, so the brand guardrails can check that prompt
 * again whenever the post is audited, and the approver can see it.
 */
const generatedImageSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => newId("img") },
    workspaceId: { type: String, required: true, ref: "Workspace" },
    userId: { type: String, required: true, ref: "User" },
    hash: { type: String, required: true },
    prompt: { type: String, required: true },
    aspectRatio: { type: String, default: "1:1" },
    width: { type: Number },
    height: { type: Number },
    seed: { type: Number },
    provider: { type: String, required: true },
    model: { type: String, default: "" },
    guardrails: { type: mongoose.Schema.Types.Mixed, default: {} },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

generatedImageSchema.index({ workspaceId: 1, hash: 1 });

const GeneratedImage =
  mongoose.models.GeneratedImage || mongoose.model("GeneratedImage", generatedImageSchema);

/** The key a generated image is stored under: a SHA-256 of its data URL. */
function hashMediaUrl(url) {
  return crypto.createHash("sha256").update(String(url)).digest("hex");
}

async function create(data) {
  const doc = await GeneratedImage.create(data);
  return withId(doc.toObject());
}

/**
 * The generated-image records for those of `mediaUrls` that were made in this
 * workspace, in the same order as the URLs. URLs that weren't generated here
 * are left out.
 */
async function findForMediaUrls(workspaceId, mediaUrls = []) {
  if (!workspaceId) return [];
  const candidates = (mediaUrls || [])
    .map((url, mediaIndex) => ({ url, mediaIndex }))
    .filter(({ url }) => typeof url === "string" && url.startsWith("data:image/"))
    .map(({ url, mediaIndex }) => ({ hash: hashMediaUrl(url), mediaIndex }));
  if (candidates.length === 0) return [];
  const docs = await GeneratedImage.find({
    workspaceId,
    hash: { $in: candidates.map((c) => c.hash) },
  }).lean();
  const byHash = new Map(docs.map((d) => [d.hash, withId(d)]));
  return candidates
    .filter((c) => byHash.has(c.hash))
    .map((c) => ({ ...byHash.get(c.hash), mediaIndex: c.mediaIndex }));
}

module.exports = { GeneratedImage, hashMediaUrl, create, findForMediaUrls };
