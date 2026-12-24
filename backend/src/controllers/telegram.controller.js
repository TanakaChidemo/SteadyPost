const crypto = require("crypto");
const linking = require("../services/telegram/linking.service");
const bot = require("../services/telegram/bot");
const { TelegramApiError } = require("../services/telegram/telegramClient");
const logger = require("../config/logger");

/** GET /telegram/status — whether the signed-in user has Telegram linked. */
async function status(req, res) {
  res.json(await linking.status(req.user.id));
}

/** POST /telegram/link — a single-use t.me link that connects the signed-in user. */
async function startLink(req, res) {
  try {
    res.status(201).json(await linking.startLink(req.user.id));
  } catch (err) {
    if (err instanceof linking.TelegramLinkError) return res.status(err.status).json({ error: err.message, code: err.code });
    // Telegram itself failed, e.g. getMe when TELEGRAM_BOT_USERNAME isn't set.
    if (err instanceof TelegramApiError) {
      logger.warn({ method: err.method, status: err.status }, "Telegram unavailable while starting a link");
      return res.status(502).json({ error: "Telegram isn't responding right now. Try again in a minute.", code: "TELEGRAM_UNAVAILABLE" });
    }
    throw err;
  }
}

/** DELETE /telegram/link — disconnects the signed-in user's Telegram account. */
async function unlink(req, res) {
  res.json(await linking.unlink(req.user.id));
}

const digest = (value) => crypto.createHash("sha256").update(String(value)).digest();

function hasValidSecret(req) {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET;
  const got = req.get("X-Telegram-Bot-Api-Secret-Token");
  if (!expected || !got) return false;
  return crypto.timingSafeEqual(digest(got), digest(expected));
}

/**
 * POST /telegram/webhook — updates from Telegram. Anything without the right
 * X-Telegram-Bot-Api-Secret-Token header is refused before it's read.
 *
 * A handled update always gets 200, even if handling it failed: Telegram
 * re-sends anything else, and holds back later updates until it gets through,
 * so one bad update would stall the bot.
 */
async function webhook(req, res) {
  if (!hasValidSecret(req)) return res.status(401).json({ error: "Unauthorized" });
  try {
    await bot.handleUpdate(req.body);
  } catch (err) {
    logger.error({ err, updateId: req.body?.update_id }, "Telegram update failed");
  }
  return res.sendStatus(200);
}

module.exports = { status, startLink, unlink, webhook };
