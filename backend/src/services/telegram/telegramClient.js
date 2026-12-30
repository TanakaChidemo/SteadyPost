/**
 * A thin client for the Telegram Bot API (F11, #24.1): only the calls F11
 * makes. Everything else in the backend reaches Telegram through the Notifier
 * (services/notifier) or the bot's update handler (./bot.js), never directly.
 *
 * Config: TELEGRAM_BOT_TOKEN (from @BotFather), TELEGRAM_WEBHOOK_SECRET (any
 * 1-256 characters from A-Z, a-z, 0-9, _ and -), optional TELEGRAM_BOT_USERNAME
 * (saves a getMe call) and TELEGRAM_API_BASE (for a local stub).
 *
 * Errors never include the request URL, which contains the bot token.
 */
const TIMEOUT_MS = 10_000;
// Telegram refuses messages over 4096 characters.
const MAX_TEXT = 4096;

class TelegramApiError extends Error {
  constructor(method, status, description) {
    super(`Telegram ${method} failed: ${description}`);
    this.name = "TelegramApiError";
    this.method = method;
    this.status = status;
    this.description = description;
  }
}

const apiBase = () => (process.env.TELEGRAM_API_BASE || "https://api.telegram.org").replace(/\/+$/, "");

/** True when the bot can both send and receive: a token and a webhook secret are set. */
function isConfigured() {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_WEBHOOK_SECRET);
}

async function call(method, payload = {}, { timeoutMs = TIMEOUT_MS } = {}) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new TelegramApiError(method, 0, "TELEGRAM_BOT_TOKEN is not set");

  let res;
  try {
    res = await fetch(`${apiBase()}/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new TelegramApiError(method, 0, err.name === "TimeoutError" ? "timed out" : "network error");
  }

  let body = null;
  try {
    body = await res.json();
  } catch {
    // Not JSON: reported below with the HTTP status.
  }
  if (!res.ok || !body?.ok) {
    throw new TelegramApiError(method, res.status, body?.description || `HTTP ${res.status}`);
  }
  return body.result;
}

let cachedUsername = null;

/** The bot's @username, without the @, for t.me links. */
async function getBotUsername() {
  if (process.env.TELEGRAM_BOT_USERNAME) return process.env.TELEGRAM_BOT_USERNAME.replace(/^@/, "");
  if (!cachedUsername) cachedUsername = (await call("getMe")).username;
  return cachedUsername;
}

const inlineKeyboard = (buttons) => ({
  inline_keyboard: buttons.map((row) =>
    row.map((b) => (b.url ? { text: b.label, url: b.url } : { text: b.label, callback_data: b.callbackData }))
  ),
});

/**
 * `buttons` is rows of { label, callbackData } or { label, url }. Plain text
 * only (no parse_mode), so business names and drafts need no escaping.
 */
async function sendMessage(chatId, text, buttons = []) {
  const payload = { chat_id: chatId, text: String(text).slice(0, MAX_TEXT), disable_web_page_preview: true };
  if (buttons.length) payload.reply_markup = inlineKeyboard(buttons);
  return call("sendMessage", payload);
}

/** Replaces a message's text and its buttons (none given: they're removed). */
async function editMessage(chatId, messageId, text, buttons = []) {
  return call("editMessageText", {
    chat_id: chatId,
    message_id: messageId,
    text: String(text).slice(0, MAX_TEXT),
    disable_web_page_preview: true,
    reply_markup: inlineKeyboard(buttons),
  });
}

/** Answers a button tap; `text` shows as a short notice in the chat. */
async function answerCallbackQuery(callbackQueryId, text) {
  return call("answerCallbackQuery", { callback_query_id: callbackQueryId, text: String(text || "").slice(0, 200) });
}

/** Takes the buttons off a message once it's been decided. */
async function removeButtons(chatId, messageId) {
  return call("editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
}

async function setWebhook(url) {
  return call("setWebhook", {
    url,
    secret_token: process.env.TELEGRAM_WEBHOOK_SECRET,
    allowed_updates: ["message", "callback_query"],
  });
}

async function getWebhookInfo() {
  return call("getWebhookInfo");
}

async function deleteWebhook() {
  return call("deleteWebhook");
}

module.exports = {
  MAX_TEXT,
  TelegramApiError,
  isConfigured,
  call,
  getBotUsername,
  sendMessage,
  editMessage,
  answerCallbackQuery,
  removeButtons,
  setWebhook,
  getWebhookInfo,
  deleteWebhook,
};
