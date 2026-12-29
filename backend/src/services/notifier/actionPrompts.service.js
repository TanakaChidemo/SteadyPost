/**
 * The one place a button tap is turned back into a decision (F11, #24.1).
 *
 * A feature registers a handler for its kind of message (e.g. #24.4's
 * "opportunity", later #27) with the actions it offers and the permission
 * each needs. The Notifier issues a prompt per message; its buttons carry
 * only a short random token. When someone taps one, `tap` finds the prompt
 * from the token and, before the handler runs, checks again:
 *
 * - the tap comes from the person it was sent to (the Telegram account linked
 *   to that user),
 * - it hasn't expired and the message hasn't been decided already,
 * - the business is still active, they're still on its team and their role
 *   still allows the action.
 *
 * The handler then acts on the workspace and item the prompt was issued for,
 * never anything the tap says, so a button can't reach another business.
 * The first button used decides the message: the others stop working.
 */
const actionPromptModel = require("../../models/actionPrompt.model");
const membershipModel = require("../../models/membership.model");
const workspaceModel = require("../../models/workspace.model");
const { can } = require("../../auth/permissions");
const logger = require("../../config/logger");

const DEFAULT_LIFETIME_MS = 48 * 60 * 60 * 1000;

class PromptError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const handlers = new Map();

/**
 * `actions` maps each action to the permission it needs, e.g.
 * { approve: "opportunity.respond", skip: "opportunity.respond" }.
 * `handle({ prompt, action, user, membership, workspace })` makes the
 * decision and returns { text, outcome?, link? }: `text` is shown to the
 * person, and `link` ({ label, url }) replaces the message's buttons.
 * To refuse, throw an error with a `status` below 500 and a plain message.
 */
function registerHandler(kind, { actions, handle }) {
  if (!kind || typeof handle !== "function" || !actions || !Object.keys(actions).length) {
    throw new Error("registerHandler needs a kind, its actions and a handle function");
  }
  for (const permission of Object.values(actions)) can("owner", permission); // throws on an unknown permission
  handlers.set(kind, { actions, handle });
}

function unregisterHandler(kind) {
  handlers.delete(kind);
}

/**
 * Issues a prompt for one message to `userId` in `workspaceId`. Returns
 * { prompt, tokens }, one token per action, in order. Only someone who may
 * take every action offered gets one.
 */
async function issue({
  workspaceId,
  userId,
  kind,
  ref = null,
  actions,
  expiresAt,
  contentHash = null,
  shownAccountId = null,
  channel = "telegram",
}) {
  const handler = handlers.get(kind);
  if (!handler) throw new PromptError(400, "UNKNOWN_KIND", `No handler is registered for ${kind} messages.`);
  if (!Array.isArray(actions) || !actions.length) throw new PromptError(400, "NO_ACTIONS", "A prompt needs at least one action.");
  const unknown = actions.find((a) => !handler.actions[a]);
  if (unknown) throw new PromptError(400, "UNKNOWN_ACTION", `${kind} messages don't offer "${unknown}".`);

  const membership = await membershipModel.findByUserAndWorkspace(userId, workspaceId);
  if (!membership || actions.some((a) => !can(membership.role, handler.actions[a]))) {
    throw new PromptError(403, "FORBIDDEN", "These buttons only go to someone who can use them.");
  }

  return actionPromptModel.create({
    workspaceId,
    userId,
    kind,
    ref: ref === null ? null : String(ref),
    actions,
    channel,
    contentHash,
    shownAccountId,
    expiresAt: expiresAt || new Date(Date.now() + DEFAULT_LIFETIME_MS),
  });
}

/** Checks the prompt can still be used by `user` for `action` right now. Returns their membership and the workspace. */
async function checkUsable(prompt, action, user) {
  if (prompt.expiresAt <= new Date()) throw new PromptError(410, "EXPIRED", "This has expired. Open SteadyPost to see what's new.");
  const workspace = await workspaceModel.findById(prompt.workspaceId);
  if (!workspace || !(await workspaceModel.filterActiveIds([workspace.id])).length) {
    throw new PromptError(404, "NOT_FOUND", "This business is no longer on SteadyPost.");
  }
  const membership = await membershipModel.findByUserAndWorkspace(user.id, prompt.workspaceId);
  if (!membership) throw new PromptError(403, "FORBIDDEN", "You're no longer on this team.");
  const handler = handlers.get(prompt.kind);
  if (!handler || !handler.actions[action]) throw new PromptError(410, "UNAVAILABLE", "This button no longer works. Open SteadyPost instead.");
  if (!can(membership.role, handler.actions[action])) {
    throw new PromptError(403, "FORBIDDEN", "Your role on this team doesn't allow that any more.");
  }
  return { handler, membership, workspace };
}

const DONE_TEXT = "Already done.";

/**
 * Uses the button with `token`, tapped by `user` (the SteadyPost user linked
 * to the Telegram account that tapped). Never throws for a refusal: returns
 * { text, closed, code, link? } where `text` is the answer to show and `closed`
 * says the message is decided (or dead) and its buttons can be removed.
 */
async function tap({ token, user }) {
  try {
    return await decide(token, user);
  } catch (err) {
    if (err.status && err.status < 500) {
      return { text: err.message, closed: ["EXPIRED", "NOT_FOUND", "UNAVAILABLE"].includes(err.code), code: err.code };
    }
    logger.error({ err }, "Button tap failed");
    return { text: "Something went wrong. Try again, or open SteadyPost.", closed: false, code: "ERROR" };
  }
}

async function decide(token, user) {
  const prompt = token && (await actionPromptModel.findByToken(token));
  if (!prompt) throw new PromptError(404, "INVALID", "This button isn't valid any more.");
  if (!user || prompt.userId !== user.id) throw new PromptError(403, "WRONG_PERSON", "This message was sent to someone else.");

  const action = prompt.buttons.find((b) => b.tokenHash === actionPromptModel.hashToken(token)).action;
  if (prompt.usedAt) return alreadyDecided(prompt);
  await checkUsable(prompt, action, user);

  // Claim it, so two taps at the same moment (or two buttons) decide once.
  if (!(await actionPromptModel.claim(prompt.id, action))) {
    return alreadyDecided(await actionPromptModel.findById(prompt.id));
  }

  try {
    // Checked again now it's ours: the role may have changed in between.
    const { handler, membership, workspace } = await checkUsable(prompt, action, user);
    const result = (await handler.handle({ prompt, action, user, membership, workspace })) || {};
    await actionPromptModel.recordOutcome(prompt.id, result.outcome || action);
    return { text: result.text || "Done.", closed: true, code: "DONE", link: result.link || null };
  } catch (err) {
    await actionPromptModel.release(prompt.id, err.code || "error");
    throw err;
  }
}

function alreadyDecided(prompt) {
  if (prompt.usedAt && !prompt.outcome) {
    throw new PromptError(409, "IN_PROGRESS", "That's being done right now.");
  }
  if (!prompt.usedAt) throw new PromptError(409, "TRY_AGAIN", "That didn't go through just now. Tap it again.");
  return { text: DONE_TEXT, closed: true, code: "ALREADY_DONE" };
}

module.exports = { PromptError, DEFAULT_LIFETIME_MS, registerHandler, unregisterHandler, issue, tap };
