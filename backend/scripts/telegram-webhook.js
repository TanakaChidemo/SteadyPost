/**
 * Points the Telegram bot's webhook at this backend, or shows or removes it
 * (F11, #24.1). Production registers itself on startup; use this locally,
 * e.g. with a tunnel, and always with your own test bot's token, never the
 * production bot's.
 *
 * Run it in the backend container, where the packages are installed:
 *
 *   docker exec steadypost_backend node scripts/telegram-webhook.js set     # BACKEND_URL must be https
 *   docker exec steadypost_backend node scripts/telegram-webhook.js info
 *   docker exec steadypost_backend node scripts/telegram-webhook.js delete
 *
 * Reads TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and BACKEND_URL from
 * backend/.env. Never prints the token or the secret.
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });

const telegramClient = require("../src/services/telegram/telegramClient");
const { registerWebhook } = require("../src/services/telegram/webhook.service");

async function main() {
  const command = process.argv[2] || "info";
  if (command === "set") {
    const result = await registerWebhook();
    if (!result.registered) {
      const why = {
        not_configured: "set TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET in backend/.env",
        no_https_backend_url: "set BACKEND_URL to this backend's public https address",
      }[result.reason];
      throw new Error(`Not registered: ${why}`);
    }
    console.log(`Webhook set to ${result.url}`);
  } else if (command === "info") {
    const info = await telegramClient.getWebhookInfo();
    console.log(JSON.stringify({ url: info.url, pending: info.pending_update_count, lastError: info.last_error_message || null }, null, 2));
  } else if (command === "delete") {
    await telegramClient.deleteWebhook();
    console.log("Webhook removed");
  } else {
    throw new Error(`Unknown command: ${command} (use set, info or delete)`);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
