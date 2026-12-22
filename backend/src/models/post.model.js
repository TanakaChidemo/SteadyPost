const mongoose = require("mongoose");
const { newId, withId } = require("../utils/id");
const smartLinkService = require("../services/smartLink.service");

const versionSchema = new mongoose.Schema(
  {
    body: { type: String, default: "" },
    editedAt: { type: Date, default: Date.now },
    editedBy: { type: String, default: null },
  },
  { _id: false }
);

const postSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => newId("post") },
    workspaceId: { type: String, required: true, index: true, ref: "Workspace" },
    campaignId: { type: String, default: null, index: true, ref: "Campaign" },
    authorId: { type: String, required: true, ref: "User" },
    channel: { type: String, required: true },
    socialAccountId: { type: String, default: null, ref: "SocialAccount" },
    // A draft can be meant for several accounts (the composer lets you pick
    // more than one). When it's sent, it becomes one post per account, each
    // with its own socialAccountId (F10).
    targetAccountIds: { type: [String], default: [] },
    content: {
      title: { type: String, default: "Untitled Post" },
      body: { type: String, default: "" },
      mediaUrls: { type: [String], default: [] },
      hashtags: { type: [String], default: [] },
    },
    status: {
      type: String,
      enum: [
        "draft",
        "pending_approval",
        "changes_requested",
        "approved",
        "scheduled",
        "publishing",
        "published",
        "failed",
        "rejected",
      ],
      default: "draft",
      index: true,
    },
    scheduledAt: { type: Date, default: null, index: true },
    publishedAt: { type: Date, default: null },
    origin: {
      type: String,
      enum: ["manual", "campaign", "opportunity"],
      default: "manual",
    },
    externalPostId: { type: String, default: null },
    // The published post's public web address on the platform, when it has one (#29).
    permalinkUrl: { type: String, default: null },
    // True when the publish went through a sandbox simulator, so no real post exists (#29).
    publishSimulated: { type: Boolean, default: false },
    // Why the platform's metrics couldn't be read the last time we tried, so
    // the app shows that instead of numbers. Cleared by the next snapshot.
    metricsError: {
      type: new mongoose.Schema(
        { reason: { type: String, default: "" }, at: { type: Date, default: Date.now } },
        { _id: false }
      ),
      default: null,
    },
    errorMessage: { type: String, default: null },
    aiMetadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    versions: { type: [versionSchema], default: [] },
  },
  { timestamps: true }
);

postSchema.index({ workspaceId: 1, status: 1 });
postSchema.index({ workspaceId: 1, scheduledAt: 1 });

const Post = mongoose.models.Post || mongoose.model("Post", postSchema);

async function findByWorkspaceId(workspaceId, { status, campaignId, limit = 100 } = {}) {
  const query = { workspaceId };
  if (status) query.status = status;
  if (campaignId) query.campaignId = campaignId;
  const docs = await Post.find(query).sort({ updatedAt: -1 }).limit(limit).lean();
  return docs.map(withId);
}

const SUMMARY_UP_NEXT_LIMIT = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Counts a business's posts by status for the dashboard, in the database so
 * the numbers stay right however many posts there are. Also how many went out
 * in the last 30 days and the next few scheduled posts.
 */
async function summaryForWorkspace(workspaceId, now = new Date()) {
  const [grouped, publishedLast30Days, upNext] = await Promise.all([
    Post.aggregate([{ $match: { workspaceId } }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
    Post.countDocuments({
      workspaceId,
      status: "published",
      publishedAt: { $gte: new Date(now.getTime() - 30 * DAY_MS) },
    }),
    Post.find({ workspaceId, status: "scheduled", scheduledAt: { $gte: now } })
      .sort({ scheduledAt: 1 })
      .limit(SUMMARY_UP_NEXT_LIMIT)
      .lean(),
  ]);
  const counts = Object.fromEntries(grouped.map((g) => [g._id, g.count]));
  return { counts, publishedLast30Days, upNext: upNext.map(withId) };
}

async function findById(id) {
  return withId(await Post.findById(id).lean());
}

async function findOne(query) {
  return withId(await Post.findOne(query).lean());
}

async function create(data) {
  const doc = await Post.create(data);
  const created = withId(doc.toObject());
  // F25: Every post gets a smart link at creation time regardless of channel.
  await smartLinkService.ensureForPost(created).catch(() => {});
  return created;
}

async function updateById(id, updates) {
  return withId(await Post.findByIdAndUpdate(id, updates, { new: true }).lean());
}

/** Updates the post only if its status is still `status`; null if it moved on. */
async function updateIfStatus(id, status, updates) {
  return withId(await Post.findOneAndUpdate({ _id: id, status }, updates, { new: true }).lean());
}

async function deleteOne(query) {
  return Post.deleteOne(query);
}

async function createMany(items) {
  const docs = await Post.insertMany(items);
  const created = docs.map((d) => withId(d.toObject()));
  // F25: Every batch-created post gets a smart link at creation time regardless of channel.
  await smartLinkService.ensureForPosts(created).catch(() => {});
  return created;
}

module.exports = {
  Post,
  findByWorkspaceId,
  summaryForWorkspace,
  findById,
  findOne,
  create,
  createMany,
  updateById,
  updateIfStatus,
  deleteOne,
};
