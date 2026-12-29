const crypto = require("crypto");
const mongoose = require("mongoose");
const { newId, withId } = require("../utils/id");

/**
 * One message with one-tap choices, sent to one person through the Notifier
 * (F11, #24.1), e.g. an opportunity nudge with Approve / Skip / Snooze.
 *
 * Each button carries only a short random token, never ids: the server finds
 * the workspace, the person and what the message is about from the token. The
 * message is decided once: the first button that's used uses up the others.
 */
const actionPromptSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => newId("aprompt") },
    workspaceId: { type: String, required: true, index: true, ref: "Workspace" },
    userId: { type: String, required: true, index: true, ref: "User" }, // who it was sent to
    kind: { type: String, required: true }, // which handler decides it, e.g. "opportunity"
    ref: { type: String, default: null }, // what it's about, e.g. an opportunity id
    // A fingerprint of what the message showed, so a tap can't approve something that changed since (#24.4).
    contentHash: { type: String, default: null },
    // The account the message said it would go out from (its externalAccountId), so a tap can't publish to another one.
    shownAccountId: { type: String, default: null },
    buttons: [
      {
        _id: false,
        tokenHash: { type: String, required: true },
        action: { type: String, required: true },
      },
    ],
    channel: { type: String, default: "telegram" },
    messageRef: { type: String, default: null }, // e.g. "<chatId>:<messageId>" once sent
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
    usedAction: { type: String, default: null },
    outcome: { type: String, default: null }, // what happened when it was used
  },
  { timestamps: true }
);

actionPromptSchema.index({ "buttons.tokenHash": 1 }, { unique: true });
// Kept 30 days past expiry, so recent outcomes can still be looked up, then deleted.
const KEEP_AFTER_EXPIRY_SECONDS = 30 * 24 * 60 * 60;
actionPromptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: KEEP_AFTER_EXPIRY_SECONDS });

const ActionPrompt = mongoose.models.ActionPrompt || mongoose.model("ActionPrompt", actionPromptSchema);

const hashToken = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");

/** Creates the prompt. Returns it and the raw token for each action, in order. */
async function create({ actions, ...data }) {
  const tokens = actions.map(() => crypto.randomBytes(16).toString("base64url"));
  const buttons = actions.map((action, i) => ({ action, tokenHash: hashToken(tokens[i]) }));
  const doc = await ActionPrompt.create({ ...data, buttons });
  return { prompt: withId(doc.toObject()), tokens };
}

async function findByToken(token) {
  return withId(await ActionPrompt.findOne({ "buttons.tokenHash": hashToken(token) }).lean());
}

async function findById(id) {
  return withId(await ActionPrompt.findById(id).lean());
}

/** Marks the prompt decided with `action`, only if nobody decided it first. Null if they did. */
async function claim(id, action) {
  return withId(
    await ActionPrompt.findOneAndUpdate(
      { _id: id, usedAt: null },
      { usedAt: new Date(), usedAction: action, outcome: null },
      { new: true }
    ).lean()
  );
}

async function recordOutcome(id, outcome) {
  await ActionPrompt.updateOne({ _id: id }, { outcome });
}

/** Gives back a claim whose decision failed, so an error doesn't use the buttons up. */
async function release(id, outcome) {
  await ActionPrompt.updateOne({ _id: id }, { usedAt: null, usedAction: null, outcome });
}

async function setMessageRef(id, messageRef) {
  await ActionPrompt.updateOne({ _id: id }, { messageRef });
}

module.exports = { ActionPrompt, hashToken, create, findByToken, findById, claim, recordOutcome, release, setMessageRef };
