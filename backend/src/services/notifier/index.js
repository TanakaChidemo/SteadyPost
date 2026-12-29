/**
 * The Notifier (F11, #24.1): the one way F11 sends someone a message.
 *
 *   send(userId, { workspaceId, text, kind, ref, expiresAt, contentHash, shownAccountId }, buttons)
 *
 * - Every message opens with the business's name, so someone with several
 *   businesses always knows which one it's about.
 * - Only goes to someone on that business's team.
 * - `buttons` is a list of { label, action } (a one-tap choice, decided by
 *   the handler registered for `kind`; see actionPrompts.service) or
 *   { label, url } (a plain link). Choices carry a short single-use token,
 *   never ids.
 *
 * Telegram is the only channel so far. Email or WhatsApp would be another
 * entry in CHANNELS with the same `send`. Whether a business wants a nudge at
 * all (its notification settings, budget and quiet hours) is decided before
 * calling this (#24.3).
 */
const userModel = require("../../models/user.model");
const workspaceModel = require("../../models/workspace.model");
const membershipModel = require("../../models/membership.model");
const actionPromptModel = require("../../models/actionPrompt.model");
const actionPrompts = require("./actionPrompts.service");
const telegramChannel = require("./telegramChannel");
const logger = require("../../config/logger");

const CHANNELS = [telegramChannel];
const BUTTONS_PER_ROW = 2;

/** Builds the message text: the business's name, a blank line, then the text. */
function withVentureName(workspaceName, text) {
  return `${workspaceName}\n\n${String(text || "").trim()}`;
}

function rows(buttons) {
  const out = [];
  for (let i = 0; i < buttons.length; i += BUTTONS_PER_ROW) out.push(buttons.slice(i, i + BUTTONS_PER_ROW));
  return out;
}

/** Whether the person has linked a channel we can message them on. */
const canReach = (user) => CHANNELS.some((c) => c.canReach(user));

/**
 * Returns { sent: true, channel, promptId } or { sent: false, reason } when
 * the person has no channel to reach them on (reason "no_channel"). Throws
 * when the message isn't allowed (not on the team, unknown action, ...).
 */
async function send(userId, message = {}, buttons = []) {
  const { workspaceId, text, kind, ref = null, expiresAt, contentHash = null, shownAccountId = null } = message;
  if (!workspaceId || !text) throw new actionPrompts.PromptError(400, "INVALID_MESSAGE", "A message needs a workspace and text.");

  const [user, workspace, membership] = await Promise.all([
    userModel.findById(userId),
    workspaceModel.findById(workspaceId),
    membershipModel.findByUserAndWorkspace(userId, workspaceId),
  ]);
  if (!user || !workspace || !membership || !(await workspaceModel.filterActiveIds([workspaceId])).length) {
    throw new actionPrompts.PromptError(403, "FORBIDDEN", "Messages only go to someone on the business's team.");
  }

  const channel = CHANNELS.find((c) => c.canReach(user));
  if (!channel) return { sent: false, reason: "no_channel" };

  const choices = buttons.filter((b) => b.action);
  let promptId = null;
  let tokens = [];
  if (choices.length) {
    const issued = await actionPrompts.issue({
      workspaceId,
      userId,
      kind,
      ref,
      actions: choices.map((b) => b.action),
      expiresAt,
      contentHash,
      shownAccountId,
      channel: channel.name,
    });
    promptId = issued.prompt.id;
    tokens = issued.tokens;
  }

  let t = 0;
  const rendered = buttons.map((b) => (b.action ? { label: b.label, token: tokens[t++] } : { label: b.label, url: b.url }));
  const { messageRef } = await channel.send(user, withVentureName(workspace.name, text), rows(rendered));
  if (promptId && messageRef) {
    // The message is out: failing here would make the caller think it wasn't, and send it twice.
    await actionPromptModel.setMessageRef(promptId, messageRef).catch((err) => {
      logger.warn({ err: err.message, promptId }, "Couldn't save where a message was sent");
    });
  }
  return { sent: true, channel: channel.name, promptId };
}

module.exports = { send, canReach, withVentureName };
