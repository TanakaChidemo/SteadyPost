const mongoose = require("mongoose");
const { newId, withId } = require("../utils/id");

const CONTACT_METHODS = ["email", "phone", "telegram", "call", "form", "direct_message"];
const INQUIRY_TYPES = ["inquiry", "order"];
const INQUIRY_STATUSES = ["new", "contacted", "converted"];

const inquirySchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => newId("inq") },
    workspaceId: { type: String, required: true, index: true, ref: "Workspace" },
    postId: { type: String, default: null, index: true, ref: "Post" },
    smartLinkId: { type: String, default: null, index: true, ref: "SmartLink" },
    sourceChannel: { type: String, default: "" },
    contactName: { type: String, default: "" },
    contactMethod: {
      type: String,
      enum: CONTACT_METHODS,
      default: "form",
    },
    contactValue: { type: String, default: "" },
    message: { type: String, default: "" },
    type: { type: String, enum: INQUIRY_TYPES, default: "inquiry" },
    status: {
      type: String,
      enum: INQUIRY_STATUSES,
      default: "new",
      index: true,
    },
    value: { type: Number, default: null },
    notes: { type: String, default: "" },
  },
  { timestamps: true }
);

inquirySchema.index({ workspaceId: 1, status: 1, createdAt: -1 });
inquirySchema.index({ workspaceId: 1, postId: 1, createdAt: -1 });

const Inquiry = mongoose.models.Inquiry || mongoose.model("Inquiry", inquirySchema);

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function findByWorkspaceId(
  workspaceId,
  { status, type, postId, channel, search, limit = 100 } = {}
) {
  const query = { workspaceId };
  if (status && INQUIRY_STATUSES.includes(status)) query.status = status;
  if (type && INQUIRY_TYPES.includes(type)) query.type = type;
  if (postId) query.postId = postId;
  if (channel) query.sourceChannel = String(channel).toLowerCase().trim();
  if (search && String(search).trim()) {
    const rx = new RegExp(escapeRegex(String(search).trim().slice(0, 100)), "i");
    query.$or = [
      { contactName: rx },
      { contactValue: rx },
      { message: rx },
      { notes: rx },
    ];
  }
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 200);
  const docs = await Inquiry.find(query).sort({ createdAt: -1 }).limit(safeLimit).lean();
  return docs.map(withId);
}

async function findById(id) {
  return withId(await Inquiry.findById(id).lean());
}

async function countByPostIds(postIds) {
  if (!Array.isArray(postIds) || postIds.length === 0) return new Map();
  const grouped = await Inquiry.aggregate([
    { $match: { postId: { $in: postIds } } },
    { $group: { _id: "$postId", count: { $sum: 1 } } },
  ]);
  return new Map(grouped.map((g) => [g._id, g.count]));
}

async function findRecentDuplicate({ smartLinkId, contactValue, message, since }) {
  if (!smartLinkId || !contactValue) return null;
  const doc = await Inquiry.findOne({
    smartLinkId,
    contactValue,
    message: message || "",
    createdAt: { $gte: since },
  }).lean();
  return withId(doc);
}

async function summaryForWorkspace(workspaceId) {
  const [byStatus, byType, valueAgg] = await Promise.all([
    Inquiry.aggregate([
      { $match: { workspaceId } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    Inquiry.aggregate([
      { $match: { workspaceId } },
      { $group: { _id: "$type", count: { $sum: 1 } } },
    ]),
    Inquiry.aggregate([
      { $match: { workspaceId, status: "converted", value: { $ne: null } } },
      { $group: { _id: null, totalValue: { $sum: "$value" }, convertedWithValue: { $sum: 1 } } },
    ]),
  ]);

  const statusCounts = { new: 0, contacted: 0, converted: 0 };
  for (const row of byStatus) {
    if (row._id in statusCounts) statusCounts[row._id] = row.count;
  }
  const typeCounts = { inquiry: 0, order: 0 };
  for (const row of byType) {
    if (row._id in typeCounts) typeCounts[row._id] = row.count;
  }
  const total = statusCounts.new + statusCounts.contacted + statusCounts.converted;
  const totalConvertedValue = valueAgg[0]?.totalValue || 0;

  return {
    total,
    byStatus: statusCounts,
    byType: typeCounts,
    totalConvertedValue: Math.round(totalConvertedValue * 100) / 100,
  };
}

async function create(data) {
  const doc = await Inquiry.create(data);
  return withId(doc.toObject());
}

async function updateById(id, updates) {
  return withId(await Inquiry.findByIdAndUpdate(id, updates, { new: true }).lean());
}

async function deleteOne(query) {
  return Inquiry.deleteOne(query);
}

module.exports = {
  Inquiry,
  CONTACT_METHODS,
  INQUIRY_TYPES,
  INQUIRY_STATUSES,
  findByWorkspaceId,
  findById,
  countByPostIds,
  findRecentDuplicate,
  summaryForWorkspace,
  create,
  updateById,
  deleteOne,
};
