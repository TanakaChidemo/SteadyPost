const crypto = require("crypto");
const mongoose = require("mongoose");
const { newId, withId } = require("../utils/id");

/**
 * A single-use link that signs one person in and opens one page (F11, #24.4),
 * sent to their own linked Telegram chat. Only the token's hash is stored.
 */
const signInLinkSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => newId("slink") },
    tokenHash: { type: String, required: true, unique: true },
    userId: { type: String, required: true, index: true, ref: "User" },
    workspaceId: { type: String, required: true, ref: "Workspace" },
    path: { type: String, required: true }, // where it opens, e.g. "/dashboard/content?draftId=..."
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Useless a day after they expire; let MongoDB drop them.
signInLinkSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

const SignInLink = mongoose.models.SignInLink || mongoose.model("SignInLink", signInLinkSchema);

const hashToken = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");

async function create(data) {
  const token = crypto.randomBytes(32).toString("base64url");
  await SignInLink.create({ ...data, tokenHash: hashToken(token) });
  return { token };
}

/** Uses the link up if it's still unused and unexpired. Null if not, so two uses at once sign in once. */
async function claim(token, now = new Date()) {
  return withId(
    await SignInLink.findOneAndUpdate(
      { tokenHash: hashToken(token), usedAt: null, expiresAt: { $gt: now } },
      { usedAt: now },
      { new: true }
    ).lean()
  );
}

module.exports = { SignInLink, hashToken, create, claim };
