/**
 * The hourly opportunity run (F11, #24.2): for every active workspace that
 * has finished onboarding, runs the three triggers and stores each new
 * opportunity once, as `pending`. #24.3 drafts, scores and sends them.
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

// Posts due to go out, for "is anything coming up?". A post waiting for the
// owner's approval counts: the nudge then would be "approve it", not "post something".
const UPCOMING_STATUSES = ["pending_approval", "approved", "scheduled", "publishing"];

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
  const [recentPosts, lastPublished, nextScheduled] = await Promise.all([
    Post.find(
      { workspaceId: workspace.id, status: "published", publishedAt: { $gte: windowStart } },
      { channel: 1, publishedAt: 1, content: 1 }
    ).lean(),
    Post.findOne({ workspaceId: workspace.id, status: "published", publishedAt: { $ne: null } }, { publishedAt: 1, channel: 1 })
      .sort({ publishedAt: -1 })
      .lean(),
    Post.findOne(
      { workspaceId: workspace.id, status: { $in: UPCOMING_STATUSES }, scheduledAt: { $gte: now, $lte: upcomingEnd } },
      { scheduledAt: 1 }
    )
      .sort({ scheduledAt: 1 })
      .lean(),
  ]);

  const latestMetrics = new Map();
  if (recentPosts.length) {
    const metrics = await PostMetrics.find({ postId: { $in: recentPosts.map((p) => p._id) } })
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
    nextScheduledAt: nextScheduled?.scheduledAt || null,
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
      nextScheduledAt: data.nextScheduledAt,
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
 * Runs the triggers for one workspace and stores what's new. Returns
 * { created, duplicates }, plus skipped: true for a workspace that hasn't
 * finished onboarding (there's no business to suggest posts for yet) or has
 * no connected account (nothing suggested could be published).
 */
async function runForWorkspace(workspace, now) {
  const [profile, settings, connected] = await Promise.all([
    businessProfileModel.findByWorkspaceId(workspace.id),
    notificationSettingsModel.findByWorkspaceId(workspace.id),
    connectedChannels(workspace.id),
  ]);
  if (!businessProfileModel.isOnboardingComplete(profile) || connected.size === 0) {
    return { created: 0, duplicates: 0, skipped: true };
  }
  const data = await loadWorkspaceData(workspace, { profile, settings }, now);

  const candidates = findCandidates(workspace, data, now);

  // A gap nudge still waiting to go out is out of date once that gap has closed (or a newer one replaced it).
  const currentGap = candidates.find((c) => c.triggerType === triggers.TRIGGERS.GAP)?.dedupeKey || null;
  await opportunityModel.Opportunity.updateMany(
    { workspaceId: workspace.id, triggerType: triggers.TRIGGERS.GAP, status: "pending", dedupeKey: { $ne: currentGap } },
    { $set: { status: "expired" } }
  );

  if (!candidates.length) return { created: 0, duplicates: 0 };

  const recipientUserId = await recipientFor(workspace, data.settings);
  const fallbackChannel = pickChannel(connected, data);

  let created = 0;
  let duplicates = 0;
  for (const c of candidates) {
    if (c.expiresAt && c.expiresAt <= now) continue;
    const saved = await opportunityModel.createIfNew({
      workspaceId: workspace.id,
      triggerType: c.triggerType,
      dedupeKey: c.dedupeKey,
      sourceReference: c.sourceReference,
      status: "pending",
      expiresAt: c.expiresAt,
      // A spike's follow-up goes where the spike was, if that's still connected.
      targetChannel: (c.targetChannel && connected.has(normalizeChannel(c.targetChannel)) ? c.targetChannel : null) || fallbackChannel,
      recipientUserId,
    });
    if (saved) created += 1;
    else duplicates += 1;
  }
  return { created, duplicates };
}

/**
 * One full run. Returns a summary:
 * { workspaces, skipped, created, duplicates, expired, failed }.
 */
async function runOpportunityTriggers({ now = new Date() } = {}) {
  // The duplicate check is the unique dedupe index. Mongoose builds it in the background after
  // connecting, so a run right after a cold start waits for it, and a run without it fails loudly
  // rather than storing duplicates.
  await opportunityModel.Opportunity.init();

  const summary = { workspaces: 0, skipped: 0, created: 0, duplicates: 0, expired: 0, failed: 0 };
  summary.expired = await opportunityModel.expirePending(now);

  const workspaces = await workspaceModel.find({ status: { $ne: "archived" } });
  for (const workspace of workspaces) {
    summary.workspaces += 1;
    try {
      const result = await runForWorkspace(workspace, now);
      if (result.skipped) summary.skipped += 1;
      summary.created += result.created;
      summary.duplicates += result.duplicates;
    } catch (err) {
      summary.failed += 1;
      logger.error({ err, workspaceId: workspace.id }, "Opportunity triggers failed for a workspace");
    }
  }
  logger.info(summary, "Opportunity triggers ran");
  return summary;
}

module.exports = { runOpportunityTriggers, runForWorkspace, findCandidates, recipientFor, pickChannel };
