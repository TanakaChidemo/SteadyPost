const telegramClient = require("./telegramClient");
const logger = require("../../config/logger");

const WEBHOOK_PATH = "/api/v1/telegram/webhook";

/** Where Telegram should send updates: BACKEND_URL plus the webhook path. */
function webhookUrl() {
  const base = (process.env.BACKEND_URL || "").replace(/\/+$/, "");
  return base ? `${base}${WEBHOOK_PATH}` : null;
}

/**
 * Points the bot's webhook at this backend. Telegram only accepts https.
 * Called on startup in production (index.js) and by
 * scripts/telegram-webhook.js. Setting it again is harmless, and picks up a
 * changed TELEGRAM_WEBHOOK_SECRET.
 */
async function registerWebhook() {
  if (!telegramClient.isConfigured()) return { registered: false, reason: "not_configured" };
  const url = webhookUrl();
  if (!url || !url.startsWith("https://")) return { registered: false, reason: "no_https_backend_url" };
  await telegramClient.setWebhook(url);
  return { registered: true, url };
}

/** Startup: registers in production unless TELEGRAM_SET_WEBHOOK_ON_START=false. Never throws. */
async function registerOnStartup() {
  const wanted = process.env.TELEGRAM_SET_WEBHOOK_ON_START
    ? process.env.TELEGRAM_SET_WEBHOOK_ON_START === "true"
    : process.env.NODE_ENV === "production";
  if (!wanted) return;
  try {
    const result = await registerWebhook();
    if (result.registered) logger.info({ url: result.url }, "Telegram webhook registered");
    else logger.info({ reason: result.reason }, "Telegram webhook not registered");
  } catch (err) {
    logger.error({ err: err.message }, "Couldn't register the Telegram webhook");
  }
}

module.exports = { WEBHOOK_PATH, webhookUrl, registerWebhook, registerOnStartup };
