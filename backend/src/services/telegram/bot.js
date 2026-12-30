/**
 * Handles the updates Telegram sends to the webhook (F11, #24.1):
 *
 * - `/start <code>` links the account (linking.service).
 * - A button tap is decided through actionPrompts.service, and the message is
 *   edited to show the result, without its buttons.
 * - Anyone not linked gets "link your account first" and nothing else.
 * - A linked user's typed message goes to the text handler, if one is set
 *   (#27, two-way chat); otherwise they're told the bot only takes taps.
 */
const telegramClient = require("./telegramClient");
const linking = require("./linking.service");
const actionPrompts = require("../notifier/actionPrompts.service");
const { tokenFromCallbackData } = require("../notifier/telegramChannel");
const { cutText } = require("../../utils/cutText");
const logger = require("../../config/logger");
// Registers what F11's buttons do, for the webhook and the local poller alike (#24.4).
require("../opportunities/buttons");

const REPLIES = {
  linkFirst:
    "Link your SteadyPost account first: in SteadyPost, open Social Accounts and choose Connect Telegram.",
  linked: (user) =>
    `You're connected, ${user.name}. SteadyPost will message you here when there's something worth posting. You can disconnect from Social Accounts in SteadyPost.`,
  alreadyLinked: (user) => `You're already connected, ${user.name}.`,
  invalid: "That link isn't valid. In SteadyPost, open Social Accounts and choose Connect Telegram for a new one.",
  used: "That link has already been used. In SteadyPost, open Social Accounts and choose Connect Telegram for a new one.",
  expired: "That link has expired: links work for 10 minutes. In SteadyPost, open Social Accounts and choose Connect Telegram for a new one.",
  notPrivate: "Open a private chat with me to connect your account.",
  taken:
    "This Telegram account is already connected to another SteadyPost account. Disconnect it there first, then try again.",
  tapsOnly: "I can't read messages yet. Use the buttons on my messages, or open SteadyPost.",
};

const LINK_REPLIES = {
  linked: (r) => REPLIES.linked(r.user),
  already_linked: (r) => REPLIES.alreadyLinked(r.user),
  invalid: () => REPLIES.invalid,
  used: () => REPLIES.used,
  expired: () => REPLIES.expired,
  not_private: () => REPLIES.notPrivate,
  taken: () => REPLIES.taken,
};

let textHandler = null;

/** For #27: `handler({ user, message })` answers a linked user's typed messages. */
function setTextHandler(handler) {
  textHandler = handler;
}

const START = /^\/start(?:@\w+)?(?:\s+(\S+))?\s*$/;

async function reply(chatId, text) {
  await telegramClient.sendMessage(chatId, text);
}

async function handleMessage(message) {
  const from = message.from;
  const chat = message.chat;
  if (!from || from.is_bot || !chat) return;

  const start = START.exec((message.text || "").trim());
  if (start && start[1]) {
    const result = await linking.redeemCode({ code: start[1], from, chat });
    return reply(chat.id, LINK_REPLIES[result.outcome](result));
  }

  const user = await linking.findLinkedUser(from.id);
  if (!user) return reply(chat.id, REPLIES.linkFirst);
  if (start) return reply(chat.id, REPLIES.alreadyLinked(user));
  if (textHandler) return textHandler({ user, message });
  return reply(chat.id, REPLIES.tapsOnly);
}

async function handleCallbackQuery(query) {
  const user = query.from && (await linking.findLinkedUser(query.from.id));
  if (!user) return telegramClient.answerCallbackQuery(query.id, REPLIES.linkFirst);

  const result = await actionPrompts.tap({ token: tokenFromCallbackData(query.data), user });
  // Telegram refuses an answer that comes too late (a slow approval); the message still shows the result.
  await telegramClient.answerCallbackQuery(query.id, result.text).catch((err) => {
    logger.warn({ err: err.message }, "Couldn't answer a Telegram button tap");
  });

  // Once a message is decided its buttons go, so nobody taps a dead one.
  const msg = query.message;
  if (result.closed && msg?.chat?.id && msg.message_id) await showResult(msg, result);
}

/** Telegram only takes https addresses on a button; any other (local development) goes in the text. */
const linkAsText = (link) => (link && !link.url.startsWith("https://") ? `\n\n${link.label}: ${link.url}` : "");
const linkAsButton = (link) => (link && link.url.startsWith("https://") ? [[{ label: link.label, url: link.url }]] : []);

/** Adds the result under the message's text and takes its buttons off (or swaps them for a link). */
async function showResult(msg, { text, code, link }) {
  const chatId = msg.chat.id;
  const added = `\n\n➡️ ${text}${linkAsText(link)}`;
  // A second tap knows nothing new, and must not write over the first one's result.
  if (msg.text && code !== "ALREADY_DONE") {
    try {
      const original = cutText(msg.text, telegramClient.MAX_TEXT - added.length);
      await telegramClient.editMessage(chatId, msg.message_id, original + added, linkAsButton(link));
      return;
    } catch (err) {
      logger.warn({ err: err.message }, "Couldn't edit a Telegram message");
    }
  }
  await telegramClient.removeButtons(chatId, msg.message_id).catch((err) => {
    logger.warn({ err: err.message }, "Couldn't remove Telegram buttons");
  });
  // The link only exists in this result, so it still has to reach the person.
  if (link) await telegramClient.sendMessage(chatId, `${text}${linkAsText(link)}`, linkAsButton(link));
}

async function handleUpdate(update) {
  if (!update || typeof update !== "object") return;
  if (update.message) return handleMessage(update.message);
  if (update.callback_query) return handleCallbackQuery(update.callback_query);
  // Other update types aren't requested (see setWebhook's allowed_updates).
}

module.exports = { REPLIES, handleUpdate, setTextHandler };
