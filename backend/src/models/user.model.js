const mongoose = require("mongoose");
const { newId, withId } = require("../utils/id");

const userSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => newId("user") },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, default: null },
    name: { type: String, required: true },
    role: { type: String, default: "member" },
    // No `default: null` here on purpose — a unique+sparse index only
    // excludes documents where the field is absent, not ones set to null,
    // so every password-only user would collide on a null googleId.
    googleId: { type: String, unique: true, sparse: true },
    // Set by linking in Telegram (#24.1). One Telegram account links to one
    // SteadyPost user. Unlinking removes `id` rather than setting it to null,
    // so the unique+sparse index skips unlinked users (see googleId above).
    // Databases made before #24.1 have a non-unique index here that Mongoose
    // won't replace: run scripts/telegram-index.js once on each of them.
    telegramIdentity: {
      id: { type: String, unique: true, sparse: true },
      username: { type: String, default: null },
      chatId: { type: String, default: null },
      linkedAt: { type: Date, default: null },
    },
    activeWorkspaceId: { type: String, default: null },
  },
  { timestamps: true }
);

const User = mongoose.models.User || mongoose.model("User", userSchema);

async function findByEmail(email) {
  return withId(await User.findOne({ email }).lean());
}

async function findById(id) {
  return withId(await User.findById(id).lean());
}

async function findByGoogleId(googleId) {
  return withId(await User.findOne({ googleId }).lean());
}

async function create({ email, passwordHash, name, role = "member", googleId, activeWorkspaceId }) {
  const doc = { email, name, role };
  if (passwordHash) doc.passwordHash = passwordHash;
  if (googleId) doc.googleId = googleId;
  if (activeWorkspaceId) doc.activeWorkspaceId = activeWorkspaceId;
  const user = await User.create(doc);
  return withId(user.toObject());
}

async function linkGoogleId(userId, googleId) {
  return withId(await User.findByIdAndUpdate(userId, { googleId }, { new: true }).lean());
}

async function setActiveWorkspace(userId, workspaceId) {
  return withId(await User.findByIdAndUpdate(userId, { activeWorkspaceId: workspaceId }, { new: true }).lean());
}

async function updateById(userId, updates) {
  return withId(await User.findByIdAndUpdate(userId, updates, { new: true }).lean());
}

async function findByTelegramId(telegramId) {
  if (telegramId === undefined || telegramId === null || telegramId === "") return null;
  return withId(await User.findOne({ "telegramIdentity.id": String(telegramId) }).lean());
}

async function linkTelegram(userId, { id, username, chatId }) {
  return withId(
    await User.findByIdAndUpdate(
      userId,
      {
        telegramIdentity: {
          id: String(id),
          username: username || null,
          chatId: String(chatId),
          linkedAt: new Date(),
        },
      },
      { new: true }
    ).lean()
  );
}

async function unlinkTelegram(userId) {
  return withId(
    await User.findByIdAndUpdate(
      userId,
      {
        $unset: { "telegramIdentity.id": "" },
        $set: { "telegramIdentity.username": null, "telegramIdentity.chatId": null, "telegramIdentity.linkedAt": null },
      },
      { new: true }
    ).lean()
  );
}

module.exports = {
  User,
  findByEmail,
  findById,
  findByGoogleId,
  findByTelegramId,
  create,
  linkGoogleId,
  linkTelegram,
  unlinkTelegram,
  setActiveWorkspace,
  updateById,
};
