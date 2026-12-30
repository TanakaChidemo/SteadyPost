/**
 * The hourly opportunity run (F11, #24.2): for every active workspace that
 * has finished onboarding, runs the three triggers and stores each new
 * opportunity once, as `pending`. Then drafts and scores them (#24.3) and
 * sends the ones that are due (#24.4), each only if it's switched on.
 *
 * Safe to run again at any time: every opportunity has a dedupeKey that's
 * unique per workspace, so a repeated or overlapping run adds nothing.
 * One workspace failing is logged and doesn't stop the others.
 */
const workspaceModel = require("../../models/workspace.model");
const businessProfileModel = require("../../models/businessProfile.model");
const notificationSettingsModel = require("../../models/notificationSettings.model");
const membershipModel = require("../../models/membership.model");
const socialAccountModel = require("../../models/socialAccount.model");
const { normalizeChannel } = require("../campaignPlanner.service");
const opportunityModel = require("../../models/opportunity.model");
const { Post } = require("../../models/post.model");
const { PostMetrics } = require("../../models/postMetrics.model");
const logger = require("../../config/logger");
const { DAY_MS, validTimeZone } = require("./localDate");
const triggers = require("./triggers");
const pipeline = require("./pipeline");
const sender = require("./sender");
// Registers what the buttons do: without it no message with buttons can be sent (scripts/run-opportunities.js doesn't load the bot).
require("./buttons");

// Drafting (#24.3) makes suggested draft posts and AI calls, so it's off unless switched on.
const draftingEnabled = () => process.env.OPPORTUNITY_DRAFTING_ENABLED === "true";
// Cloud Scheduler gives a run 300 s. Drafting can take ~16 s an AI call, so no new
// workspace starts drafting after this long; finding opportunities carries on.
const DRAFTING_TIME_BUDGET_MS = 200 * 1000;
const NO_DRAFTING = { drafted: 0, ready: 0, suppressed: 0 };
const NO_SENDING = { sent: 0, sendFailed: 0, approvalsSent: 0 };

/**
 * "Is a post on its way out?", for the posting-gap nudge: one due in the next
 * 7 days; one waiting for the owner's approval or approved without a time
 * (approval makes a post with a time "scheduled", one without "approved");
 * or one being published right now. Any of these means the nudge would be
 * "approve it" or nothing, not "post something".
 *
 * Only recent ones count without a time: a post left unapproved for weeks, or
 * stuck in "publishing", shouldn't silence the nudge for good.
 */
const UNSCHEDULED_FRESH_DAYS = 7;
const PUBLISHING_FRESH_HOURS = 24;

function upcomingPostQuery(workspaceId, now, upcomingEnd) {
  return {
    workspaceId,
    $or: [
      { status: { $in: ["pending_approval", "approved", "scheduled"] }, scheduledAt: { $gte: now, $lte: upcomingEnd } },
      {
        status: { $in: ["pending_approval", "approved"] },
        scheduledAt: null,
        updatedAt: { $gte: new Date(now.getTime() - UNSCHEDULED_FRESH_DAYS * DAY_MS) },
      },
      { status: "publishing", updatedAt: { $gte: new Date(now.getTime() - PUBLISHING_FRESH_HOURS * 3600 * 1000) } },
    ],
  };
}

/** Who gets this workspace's nudges: the first chosen recipient who's still an active member, else the owner. */
async function recipientFor(workspace, settings) {
  const chosen = settings?.nudgeRecipients || [];
  if (chosen.length) {
    const members = await membershipModel.listWorkspaceMembers(workspace.id);
    const active = new Set(members.filter((m) => m.status === "active").map((m) => m.userId));
    const pick = chosen.find((userId) => active.has(userId));
    if (pick) return pick;
  }
  return workspace.ownerId;
}

/** Everything the triggers need for one workspace, given its profile and settings. */
async function loadWorkspaceData(workspace, { profile, settings }, now) {
  const windowStart = new Date(now.getTime() - triggers.SPIKE_WINDOW_DAYS * DAY_MS);
  const upcomingEnd = new Date(now.getTime() + triggers.UPCOMING_DAYS * DAY_MS);
  const [recentPosts, lastPublished, upcoming] = await Promise.all([
    Post.find(
      { workspaceId: workspace.id, status: "published", publishedAt: { $gte: windowStart } },
      { channel: 1, publishedAt: 1, content: 1 }
    ).lean(),
    Post.findOne({ workspaceId: workspace.id, status: "published", publishedAt: { $ne: null } }, { publishedAt: 1, channel: 1 })
      .sort({ publishedAt: -1 })
      .lean(),
    Post.exists(upcomingPostQuery(workspace.id, now, upcomingEnd)),
  ]);

  const latestMetrics = new Map();
  if (recentPosts.length) {
    // Sandbox numbers (simulated: true) are made up, so they can't show a real spike.
    const metrics = await PostMetrics.find({ postId: { $in: recentPosts.map((p) => p._id) }, simulated: { $ne: true } })
      .sort({ captureTime: -1 })
      .lean();
    for (const m of metrics) if (!latestMetrics.has(m.postId)) latestMetrics.set(m.postId, m);
  }

  return {
    profile,
    settings,
    posts: recentPosts.map((p) => ({ ...p, id: p._id })),
    latestMetrics,
    lastPublished,
    hasUpcomingPost: Boolean(upcoming),
  };
}

/** The candidates all three triggers find for one workspace. */
function findCandidates(workspace, data, now) {
  const timeZone = validTimeZone(data.settings?.quietHours?.timeZone);
  return [
    ...triggers.calendarMoments({ country: data.profile?.location?.country, timeZone, now }),
    ...triggers.performanceSpikes({ posts: data.posts, latestMetrics: data.latestMetrics, now }),
    triggers.postingGap({
      lastPublishedAt: data.lastPublished?.publishedAt || null,
      hasUpcomingPost: data.hasUpcomingPost,
      workspaceCreatedAt: workspace.createdAt || null,
      gapDays: data.settings?.postingGapDays,
      timeZone,
      now,
    }),
  ].filter(Boolean);
}

/** The channels the workspace has a connected account for, e.g. Set { "facebook", "instagram" }. */
async function connectedChannels(workspaceId) {
  const accounts = await socialAccountModel.list({ workspaceId });
  return new Set(accounts.map((a) => normalizeChannel(a.platform)).filter(Boolean));
}

/**
 * Where a post about it would go: the last channel posted to, then the
 * profile's channels, then any other, as long as an account is connected
 * there, so the post can actually be published.
 */
function pickChannel(connected, data) {
  const preferred = [data.lastPublished?.channel, ...(data.profile?.activeChannels || []), ...connected];
  return preferred.map(normalizeChannel).find((c) => c && connected.has(c)) || null;
}

/**
 * Runs the triggers for one workspace and stores what's new, then drafts,
 * screens and scores its pending opportunities and readies the best (#24.3).
 * Then sends what's due (#24.4). Returns { created, duplicates, expired,
 * drafted, ready, suppressed, sent, sendFailed, approvalsSent }
 * (expired: gap nudges retired as out of date), plus skipped: true for a workspace that hasn't
 * finished onboarding (there's no business to suggest posts for yet) or has
 * no connected account (nothing suggested could be published).
 */
async function runForWorkspace(workspace, now, { draft = draftingEnabled(), send = sender.sendingEnabled() } = {}) {
  const [profile, settings, connected] = await Promise.all([
    businessProfileModel.findByWorkspaceId(workspace.id),
    notificationSettingsModel.findByWorkspaceId(workspace.id),
    connectedChannels(workspace.id),
  ]);
  if (!businessProfileModel.isOnboardingComplete(profile) || connected.size === 0) {
    return { created: 0, duplicates: 0, expired: 0, drafted: 0, ready: 0, suppressed: 0, ...NO_SENDING, skipped: true };
  }
  const data = await loadWorkspaceData(workspace, { profile, settings }, now);

  const candidates = findCandidates(workspace, data, now);

  // A gap nudge not sent yet is out of date once that gap has closed (or a newer one replaced it).
  const currentGap = candidates.find((c) => c.triggerType === triggers.TRIGGERS.GAP)?.dedupeKey || null;
  const retired = await opportunityModel.Opportunity.updateMany(
    {
      workspaceId: workspace.id,
      triggerType: triggers.TRIGGERS.GAP,
      status: { $in: ["pending", "ready"] },
      dedupeKey: { $ne: currentGap },
    },
    { $set: { status: "expired" } }
  );

  const expired = retired.modifiedCount || 0;

  const recipientUserId = candidates.length ? await recipientFor(workspace, data.settings) : null;
  const fallbackChannel = pickChannel(connected, data);

  let created = 0;
  let duplicates = 0;
  for (const c of candidates) {
    // A spike's follow-up goes where the spike was, if that's still connected.
    const spikeChannel = normalizeChannel(c.targetChannel);
    if (c.expiresAt && c.expiresAt <= now) continue;
    const saved = await opportunityModel.createIfNew({
      workspaceId: workspace.id,
      triggerType: c.triggerType,
      dedupeKey: c.dedupeKey,
      sourceReference: c.sourceReference,
      status: "pending",
      expiresAt: c.expiresAt,
      targetChannel: (spikeChannel && connected.has(spikeChannel) ? spikeChannel : null) || fallbackChannel,
      recipientUserId,
    });
    if (saved) created += 1;
    else duplicates += 1;
  }

  // Always, so drafts left by expired opportunities go even after drafting is switched off.
  await pipeline.removeUnusedDrafts(workspace.id);
  const result = { created, duplicates, expired, ...NO_DRAFTING, ...NO_SENDING };
  if (draft) {
    try {
      Object.assign(result, await pipeline.processWorkspace(workspace, { profile, settings }, now));
    } catch (err) {
      // What the triggers stored still counts; drafting picks up again next run.
      logger.error({ err, workspaceId: workspace.id }, "Opportunity drafting failed for a workspace");
      result.draftingFailed = true;
    }
  }
  if (send) {
    try {
      result.approvalsSent = await sender.sendDueApprovals(workspace, now);
      Object.assign(result, await sender.sendDue(workspace, now));
    } catch (err) {
      logger.error({ err, workspaceId: workspace.id }, "Sending opportunity nudges failed for a workspace");
      result.sendingFailed = true;
    }
  }
  return result;
}

/**
 * One full run. Returns a summary:
 * { workspaces, skipped, created, duplicates, expired, drafted, ready, suppressed, sent, sendFailed, approvalsSent, failed }.
 */
async function runOpportunityTriggers({ now = new Date() } = {}) {
  // The duplicate check is the unique dedupe index. Mongoose builds it in the background after
  // connecting, so a run right after a cold start waits for it, and a run without it fails loudly
  // rather than storing duplicates.
  await opportunityModel.Opportunity.init();

  const summary = {
    workspaces: 0, skipped: 0, created: 0, duplicates: 0, expired: 0, drafted: 0, ready: 0, suppressed: 0, ...NO_SENDING, failed: 0,
  };
  summary.expired = await opportunityModel.expirePending(now);

  // A different order each run, so when drafting runs out of time it isn't always the same workspaces that miss out.
  const workspaces = shuffle(await workspaceModel.find({ status: { $ne: "archived" } }));
  const draftUntil = Date.now() + DRAFTING_TIME_BUDGET_MS;
  for (const workspace of workspaces) {
    summary.workspaces += 1;
    try {
      const result = await runForWorkspace(workspace, now, { draft: draftingEnabled() && Date.now() < draftUntil });
      if (result.skipped) summary.skipped += 1;
      if (result.draftingFailed || result.sendingFailed) summary.failed += 1;
      summary.created += result.created;
      summary.duplicates += result.duplicates;
      summary.expired += result.expired;
      summary.drafted += result.drafted;
      summary.ready += result.ready;
      summary.suppressed += result.suppressed;
      summary.sent += result.sent;
      summary.sendFailed += result.sendFailed;
      summary.approvalsSent += result.approvalsSent;
    } catch (err) {
      summary.failed += 1;
      logger.error({ err, workspaceId: workspace.id }, "Opportunity triggers failed for a workspace");
    }
  }
  logger.info(summary, "Opportunity triggers ran");
  return summary;
}

function shuffle(items) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

module.exports = { runOpportunityTriggers, runForWorkspace, findCandidates, recipientFor, pickChannel };
