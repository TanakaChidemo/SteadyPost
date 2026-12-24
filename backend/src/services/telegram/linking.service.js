const linkCodeModel = require("../../models/telegramLinkCode.model");
const userModel = require("../../models/user.model");
const telegramClient = require("./telegramClient");

/** How long a "Connect Telegram" link works for. */
const CODE_LIFETIME_MS = 10 * 60 * 1000;

class TelegramLinkError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Starts linking for the signed-in user: a single-use code that expires in 10
 * minutes, as the t.me link the app opens. Asking again issues a new code;
 * earlier ones keep working until they expire.
 */
async function startLink(userId) {
  if (!telegramClient.isConfigured()) {
    throw new TelegramLinkError(503, "TELEGRAM_NOT_CONFIGURED", "Telegram alerts aren't set up on this server yet.");
  }
  const botUsername = await telegramClient.getBotUsername();
  const expiresAt = new Date(Date.now() + CODE_LIFETIME_MS);
  const { code } = await linkCodeModel.create({ userId, expiresAt });
  return { url: `https://t.me/${botUsername}?start=${code}`, botUsername, expiresAt };
}

/**
 * Redeems a code sent to the bot as `/start <code>`. `from` and `chat` are
 * Telegram's. Returns { outcome, user } where outcome is one of:
 * linked, already_linked, invalid, used, expired, not_private, taken.
 * Only "linked" and "already_linked" change anything.
 */
async function redeemCode({ code, from, chat }) {
  const linkCode = code && (await linkCodeModel.findByCode(code));
  if (!linkCode) return { outcome: "invalid" };
  if (linkCode.usedAt) return { outcome: "used" };
  if (linkCode.expiresAt <= new Date()) return { outcome: "expired" };
  // Nudges go to wherever the account is linked: never a group.
  if (!chat || chat.type !== "private") return { outcome: "not_private" };

  const telegramId = String(from.id);
  const holder = await userModel.findByTelegramId(telegramId);
  if (holder && holder.id !== linkCode.userId) return { outcome: "taken" };

  // Claim it, so two presses of Start link once.
  if (!(await linkCodeModel.claim(linkCode.id))) {
    const now = await linkCodeModel.findByCode(code);
    return { outcome: now?.usedAt ? "used" : "expired" };
  }

  try {
    const user = await userModel.linkTelegram(linkCode.userId, { id: telegramId, username: from.username, chatId: chat.id });
    if (!user) {
      await linkCodeModel.release(linkCode.id);
      return { outcome: "invalid" };
    }
    return { outcome: holder ? "already_linked" : "linked", user };
  } catch (err) {
    await linkCodeModel.release(linkCode.id);
    // Another user linked this Telegram account at the same moment.
    if (err.code === 11000) return { outcome: "taken" };
    throw err;
  }
}

async function unlink(userId) {
  await userModel.unlinkTelegram(userId);
  return status(userId);
}

async function status(userId) {
  const user = await userModel.findById(userId);
  const identity = user?.telegramIdentity;
  const linked = Boolean(identity?.id && identity?.chatId);
  return {
    configured: telegramClient.isConfigured(),
    linked,
    username: linked ? identity.username || null : null,
    linkedAt: linked ? identity.linkedAt || null : null,
  };
}

/** The SteadyPost user a Telegram account is linked to, or null. */
async function findLinkedUser(telegramId) {
  const user = await userModel.findByTelegramId(telegramId);
  return user?.telegramIdentity?.chatId ? user : null;
}

module.exports = { CODE_LIFETIME_MS, TelegramLinkError, startLink, redeemCode, unlink, status, findLinkedUser };
