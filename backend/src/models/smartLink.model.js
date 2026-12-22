const mongoose = require("mongoose");
const { newId, withId } = require("../utils/id");

const SMART_LINK_MODES = ["form", "telegram", "call", "redirect"];

const smartLinkSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => newId("sl") },
    workspaceId: { type: String, required: true, index: true, ref: "Workspace" },
    postId: { type: String, required: true, index: true, ref: "Post" },
    shortSlug: { type: String, required: true, unique: true },
    destinationUrl: { type: String, required: true },
    mode: { type: String, enum: SMART_LINK_MODES, default: "form" },
    ctaLabel: { type: String, default: "" },
    // Optional per-post override (Telegram @username for `telegram` mode, phone
    // number for `call` mode). Falls back to BusinessProfile.contact when empty.
    actionTarget: { type: String, default: "" },
    enabled: { type: Boolean, default: true },
    clickCount: { type: Number, default: 0 },
    formSubmissionCount: { type: Number, default: 0 },
    actionClickCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

smartLinkSchema.index({ workspaceId: 1, postId: 1 });

const SmartLink = mongoose.models.SmartLink || mongoose.model("SmartLink", smartLinkSchema);

async function findById(id) {
  return withId(await SmartLink.findById(id).lean());
}

async function findByPostId(postId) {
  const docs = await SmartLink.find({ postId }).sort({ createdAt: 1 }).lean();
  return docs.map(withId);
}

async function findPrimaryByPostId(postId) {
  return withId(await SmartLink.findOne({ postId }).sort({ createdAt: 1 }).lean());
}

async function findByPostIds(postIds) {
  if (!Array.isArray(postIds) || postIds.length === 0) return [];
  const docs = await SmartLink.find({ postId: { $in: postIds } })
    .sort({ createdAt: 1 })
    .lean();
  return docs.map(withId);
}

async function findByWorkspaceId(workspaceId, { limit = 100 } = {}) {
  const docs = await SmartLink.find({ workspaceId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();
  return docs.map(withId);
}

async function findBySlug(shortSlug) {
  return withId(await SmartLink.findOne({ shortSlug }).lean());
}

async function create(data) {
  const doc = await SmartLink.create(data);
  return withId(doc.toObject());
}

async function updateById(id, updates) {
  return withId(await SmartLink.findByIdAndUpdate(id, updates, { new: true }).lean());
}

async function incrementClick(shortSlug) {
  return withId(
    await SmartLink.findOneAndUpdate(
      { shortSlug },
      { $inc: { clickCount: 1 } },
      { new: true }
    ).lean()
  );
}

async function incrementSubmission(id) {
  return withId(
    await SmartLink.findByIdAndUpdate(
      id,
      { $inc: { formSubmissionCount: 1 } },
      { new: true }
    ).lean()
  );
}

async function incrementActionClick(id) {
  return withId(
    await SmartLink.findByIdAndUpdate(
      id,
      { $inc: { actionClickCount: 1 } },
      { new: true }
    ).lean()
  );
}

async function deleteByPostId(postId) {
  return SmartLink.deleteMany({ postId });
}

module.exports = {
  SmartLink,
  SMART_LINK_MODES,
  findById,
  findByPostId,
  findPrimaryByPostId,
  findByPostIds,
  findByWorkspaceId,
  findBySlug,
  create,
  updateById,
  incrementClick,
  incrementSubmission,
  incrementActionClick,
  deleteByPostId,
};
