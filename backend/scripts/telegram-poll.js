/**
 * Local development only (F11, #24.1): pulls updates from Telegram with
 * getUpdates and hands each one to the same handler the webhook uses, so
 * linking and button taps work without a public https address or a tunnel.
 * Production always uses the webhook (see telegram-webhook.js).
 *
 * Run it in the backend container, where the packages are installed, and
 * stop it with Ctrl+C:
 *
 *   docker exec -it steadypost_backend node scripts/telegram-poll.js
 *
 * Use your own test bot. Telegram won't serve getUpdates to a bot that has a
 * webhook, so this stops if one is set rather than removing it: that could be
 * the production bot's. Remove a test bot's webhook with
 * `node scripts/telegram-webhook.js delete`.
 *
 * It uses the database in backend/.env (MONGODB_URI), like the dev backend.
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });

const { connectDB, disconnectDB } = require("../src/config/db");
const telegramClient = require("../src/services/telegram/telegramClient");
const bot = require("../src/services/telegram/bot");

const POLL_SECONDS = 25;
const RETRY_MS = 5000;

let stopping = false;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("The poller is for local development only. Production uses the webhook.");
  if (!telegramClient.isConfigured()) {
    throw new Error("Set TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET in backend/.env first.");
  }

  const info = await telegramClient.getWebhookInfo();
  if (info.url) {
    throw new Error(
      `This bot has a webhook (${info.url}), so Telegram won't hand out updates. ` +
        "If it's your test bot, run `node scripts/telegram-webhook.js delete` and try again."
    );
  }

  await connectDB();
  const username = await telegramClient.getBotUsername();
  console.log(`Polling @${username}. Ctrl+C to stop.`);

  let offset = 0;
  while (!stopping) {
    let updates;
    try {
      updates = await telegramClient.call(
        "getUpdates",
        { offset, timeout: POLL_SECONDS, allowed_updates: ["message", "callback_query"] },
        { timeoutMs: (POLL_SECONDS + 10) * 1000 }
      );
    } catch (err) {
      if (stopping) break;
      console.error(`${err.message}; retrying in ${RETRY_MS / 1000}s`);
      await sleep(RETRY_MS);
      continue;
    }

    for (const update of updates) {
      // Moving past it first, as the webhook answers 200 either way: one bad update can't stall the rest.
      offset = update.update_id + 1;
      const kind = update.message ? "message" : update.callback_query ? "button tap" : "update";
      try {
        await bot.handleUpdate(update);
        console.log(`Handled ${kind} ${update.update_id}`);
      } catch (err) {
        console.error(`Failed ${kind} ${update.update_id}: ${err.message}`);
      }
    }
  }
}

function stop() {
  if (stopping) process.exit(1);
  stopping = true;
  console.log("Stopping after the current poll (Ctrl+C again to quit now)...");
}

process.on("SIGINT", stop);
process.on("SIGTERM", stop);

main()
  .then(() => disconnectDB())
  .then(() => process.exit(0))
  .catch(async (err) => {
    console.error(err.message);
    await disconnectDB().catch(() => {});
    process.exit(1);
  });
