/**
 * What the buttons on F11's messages do (#24.4). Requiring this registers
 * them; actionPrompts.service has already checked who tapped, that they're
 * still on the team and that their role allows it before anything here runs.
 *
 * On a nudge ("opportunity"):
 * - approve: with the tapper's real role, through approval.service. Someone who
 *   may review approves it, and it's scheduled; anyone else submits it, and the
 *   owner is asked to approve it.
 * - edit: a link that signs them in and opens the draft.
 * - snooze, skip, not_relevant: recorded (see ./feedback).
 * On the owner's approval request ("post_approval"): approve, reject, open.
 *
 * Nothing is approved that isn't exactly what the message showed.
 */
const opportunityModel = require("../../models/opportunity.model");
const postModel = require("../../models/post.model");
const userModel = require("../../models/user.model");
const notificationSettingsModel = require("../../models/notificationSettings.model");
const { registerHandler, PromptError } = require("../notifier/actionPrompts.service");
const { applyApprovalAction } = require("../approval.service");
const predictionService = require("../prediction/predictionService");
const signInLinks = require("../signInLink.service");
const { can } = require("../../auth/permissions");
const feedback = require("./feedback");
const { snooze } = require("./snooze");
const sender = require("./sender");
const { fingerprint, publishTarget, publishTime, formatWhen, whereAndWhen } = require("./suggestedPost");

const COMMENT = "Decided in Telegram";

/** For something no later tap can fix: closes the message. */
const dead = (text) => new PromptError(410, "UNAVAILABLE", text);

const ANSWERED = ["approved", "skipped", "not_relevant", "ignored"];

async function loadOpportunity(prompt) {
  const opportunity = await opportunityModel.findByIdForWorkspace(prompt.ref, prompt.workspaceId);
  if (!opportunity) throw dead("This suggestion is gone.");
  if (opportunity.expiresAt && opportunity.expiresAt <= new Date()) throw dead("The moment for this one has passed.");
  return opportunity;
}

/** The suggested post, only if it's still exactly what the message showed. */
async function loadShownPost(opportunity, prompt, statuses) {
  const post =
    opportunity.linkedDraftId && (await postModel.findOne({ _id: opportunity.linkedDraftId, workspaceId: prompt.workspaceId }));
  if (!post) throw dead("This draft has been deleted.");
  const decided = !statuses.includes(post.status);
  if (decided && post.status !== "draft") throw dead(`This post is already ${post.status.replace(/_/g, " ")}.`);
  // Back to draft means someone took it back to work on after the message went out.
  if (decided || fingerprint(post) !== prompt.contentHash) {
    throw dead("This draft was changed after I sent it. Open SteadyPost to see the new version.");
  }
  return post;
}

async function submit({ post, user, membership, workspace }) {
  const { post: submitted } = await applyApprovalAction({
    workspaceId: workspace.id,
    postId: post.id,
    actorId: user.id,
    role: membership.role,
    action: "submit",
    expectedStatus: "draft",
    comment: COMMENT,
  });
  predictionService.scheduleBackgroundPredictionCapture(submitted, { workspaceId: workspace.id });
  return submitted;
}

/** Submitting checks the brand rules again: they may have changed since the draft was screened. */
const isFlagged = (post) => post.aiMetadata?.guardrails?.passed === false;

/** Approves the suggested post and schedules it. Only for someone who may review posts. */
async function approve({ prompt, opportunity, post, user, membership, workspace }) {
  const target = await publishTarget(post, { shownAccountId: prompt.shownAccountId });
  if (target.problem) throw new PromptError(409, "NOT_READY", target.problem.text);

  // A draft that was submitted by a tap that failed after that is already waiting for approval.
  const pending = post.status === "draft" ? await submit({ post, user, membership, workspace }) : post;
  if (isFlagged(pending)) {
    return { text: "Not approved: it breaks one of your brand rules. It's waiting in SteadyPost for you to look at.", outcome: "flagged" };
  }

  const now = new Date();
  const at = publishTime(opportunity, now);
  await applyApprovalAction({
    workspaceId: workspace.id,
    postId: post.id,
    actorId: user.id,
    role: membership.role,
    action: "approve",
    expectedStatus: "pending_approval",
    comment: COMMENT,
    publishing: { scheduledAt: at, socialAccountId: target.account.id },
  });
  const settings = await notificationSettingsModel.findByWorkspaceId(workspace.id);
  const timeZone = settings?.quietHours?.timeZone;
  return { text: `Approved. It goes out ${whereAndWhen({ post, account: target.account, at, now, timeZone })}.`, outcome: "approved" };
}

/** An editor's Approve: submits the post and asks the owner. It never publishes. */
async function submitForApproval({ opportunity, post, user, membership, workspace }) {
  const pending = post.status === "draft" ? await submit({ post, user, membership, workspace }) : post;
  const owner = await userModel.findById(workspace.ownerId);
  const name = owner?.name || "the owner";
  if (isFlagged(pending)) {
    return { text: `Sent to ${name}, but it breaks one of the brand rules, so it needs a look in SteadyPost.`, outcome: "submitted" };
  }
  await sender.requestApproval(opportunity, workspace);
  return { text: `Sent to ${name} for approval.`, outcome: "submitted" };
}

/** A link that signs `user` in and opens the post, in the composer if it's a draft. */
async function openLink({ label, post, user, workspace }) {
  const param = post.status === "draft" ? "draftId" : "postId";
  const { url } = await signInLinks.create({
    userId: user.id,
    workspaceId: workspace.id,
    path: `/dashboard/content?${param}=${encodeURIComponent(post.id)}`,
  });
  return { label, url };
}
const LINK_NOTE = `The link works once, for ${signInLinks.LIFETIME_MINUTES} minutes, and signs you in: don't share it.`;

async function handleNudge({ prompt, action, user, membership, workspace }) {
  const opportunity = await loadOpportunity(prompt);
  if (ANSWERED.includes(opportunity.ownerResponse)) throw dead("This one has been answered already.");
  const record = (response) => feedback.recordResponse(workspace.id, opportunity.id, { response });

  switch (action) {
    case "approve": {
      const post = await loadShownPost(opportunity, prompt, ["draft", "pending_approval"]);
      const context = { prompt, opportunity, post, user, membership, workspace };
      return can(membership.role, "post.review") ? approve(context) : submitForApproval(context);
    }
    case "edit": {
      const post = await loadShownPost(opportunity, prompt, ["draft"]);
      const link = await openLink({ label: "Open the draft", post, user, workspace });
      await record("edited");
      return { text: `Ready to edit. ${LINK_NOTE}`, link };
    }
    case "snooze": {
      const { until } = await snooze(opportunity);
      const settings = await notificationSettingsModel.findByWorkspaceId(workspace.id);
      return { text: `Snoozed. I'll send it again after ${formatWhen(until, settings?.quietHours?.timeZone)}.` };
    }
    case "skip":
      await record("skipped");
      return { text: "Skipped." };
    default:
      await record("not_relevant");
      return { text: "Got it. You'll see fewer like this." };
  }
}

async function handleApproval({ prompt, action, user, membership, workspace }) {
  const opportunity = await loadOpportunity(prompt);
  const post = await loadShownPost(opportunity, prompt, ["pending_approval"]);
  if (action === "approve") return approve({ prompt, opportunity, post, user, membership, workspace });
  if (action === "open") {
    return { text: `Ready to open. ${LINK_NOTE}`, link: await openLink({ label: "Open the post", post, user, workspace }) };
  }
  await applyApprovalAction({
    workspaceId: workspace.id,
    postId: post.id,
    actorId: user.id,
    role: membership.role,
    action: "reject",
    expectedStatus: "pending_approval",
    comment: COMMENT,
  });
  return { text: "Rejected. It won't be published." };
}

registerHandler(sender.KINDS.NUDGE, {
  actions: {
    approve: "opportunity.respond",
    edit: "post.write",
    snooze: "opportunity.respond",
    skip: "opportunity.respond",
    not_relevant: "opportunity.respond",
  },
  handle: handleNudge,
});
registerHandler(sender.KINDS.APPROVAL, {
  actions: { approve: "post.review", reject: "post.review", open: "post.read" },
  handle: handleApproval,
});
