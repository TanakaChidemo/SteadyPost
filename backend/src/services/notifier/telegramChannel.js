/** The Notifier's Telegram channel (F11, #24.1). */
const telegramClient = require("../telegram/telegramClient");

/** Button data is "p:" + the token: 24 bytes, under Telegram's 64-byte limit. */
const CALLBACK_PREFIX = "p:";

const callbackDataFor = (token) => `${CALLBACK_PREFIX}${token}`;

/** The token in a button's callback data, or null if it isn't one of ours. */
function tokenFromCallbackData(data) {
  return typeof data === "string" && data.startsWith(CALLBACK_PREFIX) ? data.slice(CALLBACK_PREFIX.length) : null;
}

function canReach(user) {
  return Boolean(telegramClient.isConfigured() && user?.telegramIdentity?.id && user.telegramIdentity.chatId);
}

/** `buttons` is rows of { label, token } or { label, url }. */
async function send(user, text, buttons) {
  const chatId = user.telegramIdentity.chatId;
  const keyboard = buttons.map((row) =>
    row.map((b) => (b.token ? { label: b.label, callbackData: callbackDataFor(b.token) } : { label: b.label, url: b.url }))
  );
  const sent = await telegramClient.sendMessage(chatId, text, keyboard);
  return { messageRef: sent?.message_id ? `${chatId}:${sent.message_id}` : null };
}

module.exports = { name: "telegram", canReach, send, callbackDataFor, tokenFromCallbackData };
