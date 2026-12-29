/**
 * Sends F11's messages (#24.4), both with buttons decided in ./buttons:
 *
 * - sendDue: the nudges the budget lets out now, each with its draft, to the
 *   person who gets the business's nudges.
 * - Approval nudges: when an editor's tap submits a draft, the owner is asked
 *   to approve it. They wait for quiet hours to end, but don't count against the
 *   daily cap: each follows a nudge that did, and someone is waiting on it.
 *
 * A nudge is never sent twice. When Telegram refuses a message it goes back in
 * the queue; when it's unclear whether it arrived (a timeout, a Telegram server
 * error) it counts as sent.
 */
const opportunityModel = require("../../models/opportunity.model");
const postModel = require("../../models/post.model");
const userModel = require("../../models/user.model");
const membershipModel = require("../../models/membership.model");
const approvalEventModel = require("../../models/approvalEvent.model");
const notificationSettingsModel = require("../../models/notificationSettings.model");
const notifier = require("../notifier");
const { TelegramApiError } = require("../telegram/telegramClient");
const { can } = require("../../auth/permissions");
const { withId } = require("../../utils/id");
const { cutText } = require("../../utils/cutText");
const logger = require("../../config/logger");
const { claimDue, unclaim } = require("./budget");
const { isQuiet, nextSendTime } = require("./quietHours");
const { channelLabel, fingerprint, publishTarget, publishTime, whereAndWhen, reasonFor } = require("./suggestedPost");

const { Opportunity } = opportunityModel;

// Off unless switched on: no nudge goes out in production until the alarming-content check (#06.2) is in.
const sendingEnabled = () => process.env.OPPORTUNITY_SENDING_ENABLED === "true";

const BUTTONS_LIFETIME_MS = 48 * 60 * 60 * 1000;
// A Telegram message holds 4096 characters. A longer draft is cut, and then can't be approved from the message.
const MAX_BODY = 3000;

const KINDS = { NUDGE: "opportunity", APPROVAL: "post_approval" };

const buttonsExpiry = (opportunity, now) => {
  const latest = new Date(now.getTime() + BUTTONS_LIFETIME_MS);
  return opportunity.expiresAt && opportunity.expiresAt < latest ? opportunity.expiresAt : latest;
};

/** Whether a failed send certainly didn't arrive, so trying again can't send it twice. */
const certainlyNotSent = (err) => !(err instanceof TelegramApiError) || (err.status >= 400 && err.status < 500);

const shownBody = (body) => (body.length > MAX_BODY ? `${cutText(body, MAX_BODY)}…` : body);

/** Nobody has changed the suggested draft since it was made (see pipeline.removeUnusedDrafts). */
const isUntouched = (post) =>
  post.status === "draft" && new Date(post.createdAt).getTime() === new Date(post.updatedAt).getTime();

/**
 * Who gets this nudge: the person it was made for, else the business's chosen
 * recipients, else its owner; the first who's still on the team and may respond.
 */
async function recipientOf(opportunity, { workspace, settings }) {
  const members = (await membershipModel.listWorkspaceMembers(workspace.id)).filter(
    (m) => m.status === "active" && m.userId && can(m.role, "opportunity.respond")
  );
  for (const userId of [opportunity.recipientUserId, ...(settings?.nudgeRecipients || []), workspace.ownerId]) {
    const membership = userId && members.find((m) => m.userId === userId);
    if (membership) return { membership, user: await userModel.findById(userId) };
  }
  return null;
}

/** Stops a nudge whose draft is gone or already being worked on: there's nothing left to suggest. */
async function retire(opportunity) {
  await Opportunity.updateOne(
    { _id: opportunity.id, status: opportunity.status },
    { $set: opportunity.status === "ready" ? { status: "expired" } : { snoozedUntil: null } }
  );
}

function nudgeMessage({ opportunity, post, target, membership, owner, now, timeZone }) {
  const body = post.content.body;
  const canApprove = !target.problem && body.length <= MAX_BODY;
  const isApprover = can(membership.role, "post.review");
  let closing;
  if (target.problem) closing = "Instagram posts need a photo. Tap Edit to add one.";
  else if (!canApprove) closing = "This one is too long to show in full. Tap Edit to read and approve it.";
  else if (isApprover) {
    closing = `Approve, and it goes out ${whereAndWhen({ post, account: target.account, at: publishTime(opportunity, now), now, timeZone })}.`;
  } else closing = `Approve sends it to ${owner?.name || "the owner"}, who has the final say.`;

  return {
    message: {
      workspaceId: post.workspaceId,
      kind: KINDS.NUDGE,
      ref: opportunity.id,
      contentHash: fingerprint(post),
      shownAccountId: target.account?.externalAccountId,
      expiresAt: buttonsExpiry(opportunity, now),
      text: `${reasonFor(opportunity, { now, timeZone })}\n\nSuggested ${channelLabel(post.channel)} post:\n\n${shownBody(body)}\n\n${closing}`,
    },
    buttons: [
      ...(canApprove ? [{ label: isApprover ? "Approve" : "Send for approval", action: "approve" }] : []),
      { label: "Edit", action: "edit" },
      { label: "Snooze 4 hours", action: "snooze" },
      { label: "Skip", action: "skip" },
      { label: "Not relevant", action: "not_relevant" },
    ],
  };
}

/**
 * Sends the workspace's nudges that may go out at `now`. One that can't be
 * delivered (nobody has linked Telegram, or no account to publish from) waits
 * without using up the daily cap. Returns { sent, sendFailed }.
 */
async function sendDue(workspace, now = new Date()) {
  const settings = await notificationSettingsModel.ensure(workspace.id);
  const timeZone = settings.quietHours?.timeZone;
  const ready = new Map(); // opportunity id → what its message needs

  const accept = async (o) => {
    const post = o.linkedDraftId && (await postModel.findOne({ _id: o.linkedDraftId, workspaceId: workspace.id }));
    if (!post || !isUntouched(post)) {
      await retire(o);
      return false;
    }
    const recipient = await recipientOf(o, { workspace, settings });
    if (!recipient?.user || !notifier.canReach(recipient.user)) return false;
    const target = await publishTarget(post);
    if (target.problem && target.problem.code !== "NEEDS_PHOTO") return false;
    ready.set(o.id, { post, target, ...recipient });
    return true;
  };

  const claimed = await claimDue(workspace.id, now, { accept });
  const owner = claimed.length ? await userModel.findById(workspace.ownerId) : null;
  const summary = { sent: 0, sendFailed: 0 };
  for (const opportunity of claimed) {
    const context = ready.get(opportunity.id);
    try {
      const { message, buttons } = nudgeMessage({ opportunity, ...context, owner, now, timeZone });
      const result = await notifier.send(context.user.id, message, buttons);
      if (result.sent) summary.sent += 1;
      else await unclaim(opportunity); // unlinked Telegram since it was accepted
    } catch (err) {
      summary.sendFailed += 1;
      const retry = certainlyNotSent(err);
      if (retry) await unclaim(opportunity);
      logger.warn({ err: err.message, workspaceId: workspace.id, opportunityId: opportunity.id, retry }, "Opportunity nudge failed");
    }
  }
  return summary;
}

/** The person who decides on the business's posts: its owner, or another member who may. */
async function approverOf(workspace) {
  const members = (await membershipModel.listWorkspaceMembers(workspace.id)).filter(
    (m) => m.status === "active" && m.userId && can(m.role, "post.review")
  );
  const pick = members.find((m) => m.userId === workspace.ownerId) || members[0];
  return pick ? userModel.findById(pick.userId) : null;
}

/** Sends one approval nudge if it's due and still needed. Returns true if it went out. */
async function sendApprovalNudge(opportunityId, workspace, { now, timeZone }) {
  // Taking the due time first means two runs at once can't both send it.
  const taken = withId(
    await Opportunity.findOneAndUpdate(
      { _id: opportunityId, workspaceId: workspace.id, approvalNudgeDue: { $ne: null, $lte: now } },
      { $set: { approvalNudgeDue: null } }
    ).lean()
  );
  if (!taken || (taken.expiresAt && taken.expiresAt <= now)) return false;
  const post = await postModel.findOne({ _id: taken.linkedDraftId, workspaceId: workspace.id });
  if (!post || post.status !== "pending_approval") return false; // decided in the app meanwhile
  const approver = await approverOf(workspace);
  if (!approver || !notifier.canReach(approver)) return false; // it's waiting for them in the app

  const submitted = (await approvalEventModel.latestByPostIds([post.id])).get(post.id);
  const submitter = submitted && (await userModel.findById(submitted.actorId));
  const target = await publishTarget(post);
  const body = post.content.body;
  const canApprove = !target.problem && body.length <= MAX_BODY;
  const closing = canApprove
    ? `Approve, and it goes out ${whereAndWhen({ post, account: target.account, at: publishTime(taken, now), now, timeZone })}.`
    : target.problem?.text || "This one is too long to show in full. Open it to read and approve it.";
  try {
    const result = await notifier.send(
      approver.id,
      {
        workspaceId: workspace.id,
        kind: KINDS.APPROVAL,
        ref: taken.id,
        contentHash: fingerprint(post),
        shownAccountId: target.account?.externalAccountId,
        expiresAt: buttonsExpiry(taken, now),
        text: `${submitter?.name || "Your team"} sent you a suggested ${channelLabel(post.channel)} post to approve:\n\n${shownBody(body)}\n\n${closing}`,
      },
      [
        ...(canApprove ? [{ label: "Approve", action: "approve" }] : []),
        { label: "Reject", action: "reject" },
        { label: "Open in SteadyPost", action: "open" },
      ]
    );
    return result.sent;
  } catch (err) {
    const retry = certainlyNotSent(err);
    if (retry) await Opportunity.updateOne({ _id: taken.id, approvalNudgeDue: null }, { $set: { approvalNudgeDue: taken.approvalNudgeDue } });
    logger.warn({ err: err.message, workspaceId: workspace.id, opportunityId: taken.id, retry }, "Approval nudge failed");
    return false;
  }
}

/** Asks the owner to approve a draft an editor just submitted: now, or by the hourly run once quiet hours end. */
async function requestApproval(opportunity, workspace, now = new Date()) {
  const settings = await notificationSettingsModel.findByWorkspaceId(workspace.id);
  const due = nextSendTime(settings?.quietHours, now);
  await Opportunity.updateOne({ _id: opportunity.id, workspaceId: workspace.id }, { $set: { approvalNudgeDue: due } });
  if (due > now) return false;
  return sendApprovalNudge(opportunity.id, workspace, { now, timeZone: settings?.quietHours?.timeZone });
}

/** Sends the approval nudges that waited for quiet hours to end, or that Telegram refused. Returns how many went out. */
async function sendDueApprovals(workspace, now = new Date()) {
  const due = await Opportunity.find({ workspaceId: workspace.id, approvalNudgeDue: { $ne: null, $lte: now } }, { _id: 1 }).lean();
  if (!due.length) return 0;
  const settings = await notificationSettingsModel.findByWorkspaceId(workspace.id);
  // One that was refused, or due before the quiet hours were changed, can come due inside them.
  if (isQuiet(settings?.quietHours, now)) return 0;
  let sent = 0;
  for (const o of due) {
    if (await sendApprovalNudge(o._id, workspace, { now, timeZone: settings?.quietHours?.timeZone })) sent += 1;
  }
  return sent;
}

module.exports = { KINDS, MAX_BODY, sendingEnabled, sendDue, requestApproval, sendDueApprovals };
