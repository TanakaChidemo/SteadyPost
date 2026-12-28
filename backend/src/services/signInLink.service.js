/**
 * Links that sign someone in and open a page (F11, #24.4): Telegram's Edit
 * button sends one to the person who tapped it.
 *
 * Whoever opens it is signed in as that person, so it's short-lived and works
 * once, and only while their Telegram is still linked and they're still on the
 * team. The token is in the address's #fragment, which browsers don't send to
 * servers, so it stays out of access logs and Referer headers.
 */
const signInLinkModel = require("../models/signInLink.model");
const userModel = require("../models/user.model");
const membershipModel = require("../models/membership.model");
const workspaceModel = require("../models/workspace.model");
const { getPublicFrontendUrl } = require("./smartLink.service");

const LIFETIME_MINUTES = 15;

async function create({ userId, workspaceId, path }) {
  const expiresAt = new Date(Date.now() + LIFETIME_MINUTES * 60 * 1000);
  const { token } = await signInLinkModel.create({ userId, workspaceId, path, expiresAt });
  return { url: `${getPublicFrontendUrl()}/auth/link#${token}`, expiresAt };
}

/** Uses the link up. Returns { user, workspaceId, path }, or null for any link that can't be used. */
async function redeem(token) {
  if (typeof token !== "string" || !token) return null;
  const link = await signInLinkModel.claim(token);
  if (!link) return null;
  const [user, membership, active] = await Promise.all([
    userModel.findById(link.userId),
    membershipModel.findByUserAndWorkspace(link.userId, link.workspaceId),
    workspaceModel.filterActiveIds([link.workspaceId]),
  ]);
  if (!user?.telegramIdentity?.chatId || !membership || !active.length) return null;
  return { user: await userModel.setActiveWorkspace(user.id, link.workspaceId), workspaceId: link.workspaceId, path: link.path };
}

module.exports = { LIFETIME_MINUTES, create, redeem };
