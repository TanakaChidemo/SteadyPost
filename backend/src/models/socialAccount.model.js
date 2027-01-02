const mongoose = require("mongoose");
const { newId, withId } = require("../utils/id");
const { resolveAccountVerification, isGbpListingVerified } = require("../utils/gbpValidation");

const socialAccountSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => newId("sa") },
    workspaceId: { type: String, default: null, index: true },
    ownerId: { type: String, default: null, index: true },
    platform: { type: String, required: true },
    externalAccountId: { type: String, required: true },
    displayName: { type: String, required: true },
    accessToken: { type: String, default: null },
    verificationState: { type: String, default: null },
    verified: { type: Boolean, default: null },
    linkedBy: { type: String, default: null },
    linkedAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

const SocialAccount = mongoose.models.SocialAccount || mongoose.model("SocialAccount", socialAccountSchema);

function formatAccount(doc) {
  if (!doc) return null;
  const item = withId(doc);
  // Expose isVerified aliased to isGbpListingVerified / verified for any consumers
  if (item.verified !== undefined && item.isVerified === undefined) {
    item.isVerified = isGbpListingVerified(item);
  }
  return item;
}

async function list(filter) {
  const query = typeof filter === "string" ? { $or: [{ workspaceId: filter }, { ownerId: filter }] } : filter;
  const docs = await SocialAccount.find(query).sort({ linkedAt: -1 }).lean();
  return docs.map(formatAccount);
}

async function findById(id) {
  const doc = await SocialAccount.findById(id).lean();
  return formatAccount(doc);
}

async function create({
  workspaceId,
  ownerId,
  platform,
  externalAccountId,
  displayName,
  accessToken,
  verificationState,
  verified,
  isVerified,
  linkedBy,
}) {
  const resolved = resolveAccountVerification(
    platform,
    verificationState,
    typeof verified === "boolean" ? verified : isVerified
  );

  const doc = await SocialAccount.create({
    workspaceId: workspaceId || null,
    ownerId: ownerId || null,
    platform,
    externalAccountId,
    displayName,
    accessToken: accessToken || null,
    verificationState: resolved.verificationState,
    verified: resolved.verified,
    linkedBy: linkedBy || null,
  });
  return formatAccount(doc.toObject());
}

async function upsertByExternalId({
  workspaceId,
  ownerId,
  platform,
  externalAccountId,
  displayName,
  accessToken,
  verificationState,
  verified,
  isVerified,
  linkedBy,
}) {
  const resolved = resolveAccountVerification(
    platform,
    verificationState,
    typeof verified === "boolean" ? verified : isVerified
  );

  const filter = {
    workspaceId: workspaceId || null,
    platform,
    externalAccountId,
  };

  const existing = await SocialAccount.findOne(filter);
  if (existing) {
    existing.displayName = displayName || existing.displayName;
    if (accessToken !== undefined) existing.accessToken = accessToken || null;
    if (ownerId && !existing.ownerId) existing.ownerId = ownerId;
    if (linkedBy) existing.linkedBy = linkedBy;
    existing.linkedAt = new Date();
    if (verificationState !== undefined || verified !== undefined || isVerified !== undefined) {
      existing.verificationState = resolved.verificationState;
      existing.verified = resolved.verified;
    }
    await existing.save();
    return formatAccount(existing.toObject());
  }

  return create({
    workspaceId,
    ownerId,
    platform,
    externalAccountId,
    displayName,
    accessToken,
    verificationState,
    verified,
    isVerified,
    linkedBy,
  });
}

async function deleteOne(filter) {
  const result = await SocialAccount.deleteOne(filter);
  return { deletedCount: result.deletedCount };
}

module.exports = { SocialAccount, list, findById, create, upsertByExternalId, deleteOne };
