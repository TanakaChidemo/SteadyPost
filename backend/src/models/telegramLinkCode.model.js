const crypto = require("crypto");
const mongoose = require("mongoose");
const { newId, withId } = require("../utils/id");

/**
 * A one-time code that links a Telegram account to the signed-in SteadyPost
 * user (F11, #24.1). The app shows it as `t.me/<bot>?start=<code>`; the bot
 * redeems it when that user presses Start. Only its hash is stored.
 */
const telegramLinkCodeSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => newId("tglink") },
    codeHash: { type: String, required: true, unique: true },
    userId: { type: String, required: true, index: true, ref: "User" },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Codes are useless a day after they expire; let MongoDB drop them.
telegramLinkCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

const TelegramLinkCode =
  mongoose.models.TelegramLinkCode || mongoose.model("TelegramLinkCode", telegramLinkCodeSchema);

const hashCode = (code) => crypto.createHash("sha256").update(String(code)).digest("hex");

async function create({ userId, expiresAt }) {
  // 16 random bytes = 22 URL-safe characters: Telegram's start parameter allows
  // up to 64 characters from A-Z, a-z, 0-9, _ and -.
  const code = crypto.randomBytes(16).toString("base64url");
  const doc = await TelegramLinkCode.create({ userId, expiresAt, codeHash: hashCode(code) });
  return { linkCode: withId(doc.toObject()), code };
}

async function findByCode(code) {
  return withId(await TelegramLinkCode.findOne({ codeHash: hashCode(code) }).lean());
}

/** Marks the code used if it's still unused and unexpired. Null if not. */
async function claim(id, now = new Date()) {
  return withId(
    await TelegramLinkCode.findOneAndUpdate(
      { _id: id, usedAt: null, expiresAt: { $gt: now } },
      { usedAt: now },
      { new: true }
    ).lean()
  );
}

/** Gives a claimed code back, e.g. when the link itself couldn't be saved. */
async function release(id) {
  await TelegramLinkCode.updateOne({ _id: id }, { usedAt: null });
}

module.exports = { TelegramLinkCode, hashCode, create, findByCode, claim, release };
