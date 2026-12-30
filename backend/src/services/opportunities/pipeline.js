/**
 * Turns a workspace's pending opportunities into a few ready nudges (F11, #24.3):
 *
 *   rank → draft (top few) → screen with guardrails → predict engagement →
 *   score → choose the best within the day's budget → ready, with a draft Post
 *
 * 1. Rank every pending opportunity by the most it could score (weight × fit,
 *    as if the draft did as well as possible). One that can't reach the
 *    workspace's threshold even then is suppressed (low_score) undrafted.
 * 2. Draft the best DRAFTS_PER_RUN of the rest, so a run makes a bounded number
 *    of AI calls. A draft the AI didn't write (template fallback) doesn't count:
 *    the opportunity is tried again next run, MAX_DRAFT_ATTEMPTS times in all.
 * 3. Screen each draft with the guardrails. A flagged draft is never sent: it's
 *    suppressed (guardrails) with sensitivityFlag set, and kept for the record.
 * 4. Score it with #19's predicted engagement. Below the threshold: suppressed.
 * 5. Of the drafted ones, make the best READY_PER_RUN ready, as long as the
 *    day's cap has room (nudges sent today + ones already ready). Each gets a
 *    draft Post and a sendAfter (now, or the end of the quiet hours). The rest
 *    keep their draft and wait for a later run.
 *
 * Nothing here sends anything: ./sender takes ready ones through claimDue() (#24.4).
 */
const opportunityModel = require("../../models/opportunity.model");
const postModel = require("../../models/post.model");
const smartLinkModel = require("../../models/smartLink.model");
const guardrailsService = require("../guardrails/guardrailsService");
const predictionService = require("../prediction/predictionService");
const logger = require("../../config/logger");
const { validTimeZone, localYmd } = require("./localDate");
const { nextSendTime } = require("./quietHours");
const scoring = require("./scoring");
const { writeDraft } = require("./drafting");

const DRAFTS_PER_RUN = 3;
const READY_PER_RUN = 2;
const MAX_DRAFT_ATTEMPTS = 3;
const DEFAULT_DAILY_CAP = 5;

const { Opportunity } = opportunityModel;

/** Not answered in the app already: claimDue() never sends an answered one, so it needs no draft and no place. */
const UNANSWERED = { ownerResponse: { $in: [null, "snoozed"] } };

function dailyCapOf(settings) {
  const cap = settings?.dailyCap;
  return Number.isInteger(cap) && cap >= 1 ? cap : DEFAULT_DAILY_CAP;
}

/** Nudges already sent on the business's `day`. */
const sentOn = (settings, day) => (settings?.sendDay === day ? settings.sendsToday || 0 : 0);

const byScoreThenExpiry = (a, b) =>
  b.score - a.score || (a.expiresAt?.getTime?.() ?? Infinity) - (b.expiresAt?.getTime?.() ?? Infinity);

/** Marks a pending opportunity suppressed. Returns true if it was still pending. */
async function suppress(id, reason, extra = {}) {
  const res = await Opportunity.updateOne(
    { _id: id, status: "pending" },
    { $set: { status: "suppressed", suppressedReason: reason, ...extra } }
  );
  return res.modifiedCount === 1;
}

/** The guardrails' verdict, as stored on the opportunity. */
function guardrailsSummary(audit) {
  const violations = audit?.violations || [];
  return {
    passed: Boolean(audit?.passed),
    categories: [...new Set(violations.map((v) => v.category).filter(Boolean))],
    messages: violations.map((v) => String(v.message || "")).filter(Boolean).slice(0, 10),
  };
}

async function predict(opportunity, body, { workspaceId, timeZone }) {
  try {
    return await predictionService.scoreDraft({
      workspaceId,
      draft: { body, channel: opportunity.targetChannel, origin: "opportunity" },
      channel: opportunity.targetChannel,
      timezone: timeZone,
      persist: false,
    });
  } catch (err) {
    logger.warn({ err: err.message, workspaceId, opportunityId: opportunity._id }, "Opportunity engagement prediction failed");
    return null;
  }
}

const firstSlot = (prediction) => {
  const iso = prediction?.recommendedTimeSlots?.[0]?.nextOccurrenceIso;
  const at = iso ? new Date(iso) : null;
  return at && !Number.isNaN(at.getTime()) ? at : null;
};

/** Steps 2–4 for one opportunity. Returns "drafted", "suppressed" or "retry". */
async function draftOne(opportunity, { workspaceId, profile, threshold, timeZone, weight, fit }) {
  // Counting the attempt first also claims it, so an overlapping run doesn't draft it as well.
  // Ones stored before #24.3 have no draftAttempts at all, which counts as 0.
  const attempts = opportunity.draftAttempts || 0;
  const claimed = await Opportunity.findOneAndUpdate(
    { _id: opportunity._id, status: "pending", draft: null, draftAttempts: attempts === 0 ? { $in: [0, null] } : attempts },
    { $inc: { draftAttempts: 1 } },
    { new: true }
  ).lean();
  if (!claimed) return "retry";

  const draft = await writeDraft({ ...opportunity, id: opportunity._id }, { profile, workspaceId });
  if (!draft) {
    if (claimed.draftAttempts >= MAX_DRAFT_ATTEMPTS) {
      await suppress(opportunity._id, "no_draft");
      return "suppressed";
    }
    return "retry";
  }

  const audit = await guardrailsService.auditDraft({
    content: draft.body,
    channel: opportunity.targetChannel,
    workspaceId,
    profile,
  });
  const stored = { ...draft, generatedAt: new Date(), guardrails: guardrailsSummary(audit) };
  if (!audit?.passed) {
    await suppress(opportunity._id, "guardrails", {
      sensitivityFlag: true,
      draft: stored,
      scoreBreakdown: { weight, fit, engagement: null, threshold, predictionSource: null, recommendedSlot: null },
      relevanceScore: 0,
    });
    return "suppressed";
  }

  const prediction = await predict(opportunity, draft.body, { workspaceId, timeZone });
  const parts = scoring.relevance({ weight, fit, engagement: scoring.engagementOf(prediction) });
  const scoreBreakdown = {
    weight: parts.weight,
    fit: parts.fit,
    engagement: parts.engagement,
    threshold,
    predictionSource: prediction?.source || null,
    recommendedSlot: firstSlot(prediction),
  };
  if (parts.score < threshold) {
    await suppress(opportunity._id, "low_score", { draft: stored, scoreBreakdown, relevanceScore: parts.score });
    return "suppressed";
  }
  await Opportunity.updateOne(
    { _id: opportunity._id, status: "pending" },
    { $set: { draft: stored, scoreBreakdown, relevanceScore: parts.score } }
  );
  return "drafted";
}

/** Deletes a suggested draft Post matching `filter`, and its smart link. */
async function deleteDraftPost(filter) {
  const res = await postModel.deleteOne(filter);
  if (res.deletedCount === 1) await smartLinkModel.deleteByPostId(filter._id);
  return res.deletedCount === 1;
}

/** Step 5 for one opportunity: its draft Post, then ready. Returns true if it became ready. */
async function makeReady(opportunity, { workspace, settings, parts, threshold, now }) {
  const { score, weight, fit, engagement } = parts;
  const sendAfter = nextSendTime(settings?.quietHours, now);
  // Quiet until after its moment has passed: it would never go out, so don't make a draft for it.
  if (opportunity.expiresAt && sendAfter >= opportunity.expiresAt) return false;

  const authorId = opportunity.recipientUserId || workspace.ownerId;
  const body = opportunity.draft.body;
  const post = await postModel.create({
    workspaceId: workspace.id,
    authorId,
    channel: opportunity.targetChannel,
    content: { title: titleFor(opportunity), body, mediaUrls: [], hashtags: [] },
    status: "draft",
    origin: "opportunity",
    aiMetadata: {
      opportunityId: opportunity._id,
      triggerType: opportunity.triggerType,
      relevanceScore: score,
      provider: opportunity.draft.provider,
      model: opportunity.draft.model,
    },
    versions: [{ body, editedAt: now, editedBy: null }],
  });

  const updated = await Opportunity.updateOne(
    { _id: opportunity._id, status: "pending" },
    {
      $set: {
        status: "ready",
        linkedDraftId: post.id,
        sendAfter,
        relevanceScore: score,
        // Kept in step with the score, which may have moved since it was drafted.
        scoreBreakdown: { ...opportunity.scoreBreakdown, weight, fit, engagement, threshold },
      },
    }
  );
  if (updated.modifiedCount !== 1) {
    // Something else moved it on (an overlapping run, or it expired) since it was read.
    await deleteDraftPost({ _id: post.id, status: "draft" });
    return false;
  }
  return true;
}

function titleFor(opportunity) {
  const snippet = String(opportunity.sourceReference?.snippet || "").split(",")[0].trim();
  const label = { calendar_moment: snippet || "Upcoming occasion", performance_spike: "Follow-up post", posting_gap: "Keep in touch" };
  return `Suggested: ${label[opportunity.triggerType] || "Opportunity"}`.slice(0, 120);
}

/**
 * Runs steps 1–5 for one workspace. Needs its profile, settings and the
 * workspace itself. Returns { drafted, ready, suppressed }.
 */
async function processWorkspace(workspace, { profile, settings }, now = new Date()) {
  const summary = { drafted: 0, ready: 0, suppressed: 0 };
  const threshold = scoring.thresholdFor(settings?.sensitivityLevel);
  const timeZone = validTimeZone(settings?.quietHours?.timeZone);

  const pending = await Opportunity.find({
    workspaceId: workspace.id,
    status: "pending",
    ...UNANSWERED,
    $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
  }).lean();
  if (!pending.length) return summary;

  // 1. Rank by the most each could score.
  const ranked = [];
  for (const o of pending) {
    const weight = scoring.weightFor(settings, o.triggerType);
    const fit = scoring.businessFit(o, profile);
    const best = scoring.relevance({ weight, fit }).score;
    if (best < threshold) {
      const scoreBreakdown = { weight, fit, engagement: null, threshold, predictionSource: null, recommendedSlot: null };
      if (await suppress(o._id, "low_score", { scoreBreakdown, relevanceScore: best })) summary.suppressed += 1;
      continue;
    }
    ranked.push({ o, weight, fit, score: best, expiresAt: o.expiresAt });
  }

  // 2–4. Draft, screen and score the best few not drafted yet.
  const toDraft = ranked.filter((r) => !r.o.draft).sort(byScoreThenExpiry).slice(0, DRAFTS_PER_RUN);
  for (const r of toDraft) {
    const outcome = await draftOne(r.o, { workspaceId: workspace.id, profile, threshold, timeZone, weight: r.weight, fit: r.fit });
    if (outcome === "drafted") summary.drafted += 1;
    if (outcome === "suppressed") summary.suppressed += 1;
  }

  // 5. Choose the best drafted ones, within the day's budget.
  const today = localYmd(now, timeZone);
  const readyNow = await Opportunity.countDocuments({ workspaceId: workspace.id, status: "ready", ...UNANSWERED });
  const room = Math.max(0, dailyCapOf(settings) - sentOn(settings, today) - readyNow);
  if (!room) return summary;

  const drafted = await Opportunity.find({
    workspaceId: workspace.id,
    status: "pending",
    ...UNANSWERED,
    "draft.guardrails.passed": true,
    $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
  }).lean();
  const candidates = drafted
    .map((o) => {
      // The weight may have moved since it was drafted; the prediction stands.
      const weight = scoring.weightFor(settings, o.triggerType);
      const fit = scoring.businessFit(o, profile);
      const engagement = o.scoreBreakdown?.engagement ?? scoring.NEUTRAL_ENGAGEMENT;
      const parts = scoring.relevance({ weight, fit, engagement });
      return { o, parts, score: parts.score, expiresAt: o.expiresAt };
    })
    .filter((c) => c.score >= threshold)
    .sort(byScoreThenExpiry);

  for (const c of candidates) {
    if (summary.ready >= Math.min(READY_PER_RUN, room)) break;
    if (await makeReady(c.o, { workspace, settings, parts: c.parts, threshold, now })) summary.ready += 1;
  }
  return summary;
}

/**
 * An opportunity that expired before it was sent leaves its suggested draft
 * Post behind. Removes those drafts, but only while they're untouched: still
 * a draft, with the text as it was generated, and never updated since it was
 * made (adding photos, accounts or a time leaves the text as it was).
 */
async function removeUnusedDrafts(workspaceId) {
  const left = await Opportunity.find(
    { workspaceId, status: "expired", linkedDraftId: { $ne: null }, sentTime: null, "draft.body": { $exists: true } },
    { linkedDraftId: 1, draft: 1 }
  ).lean();
  for (const o of left) {
    await deleteDraftPost({
      _id: o.linkedDraftId,
      workspaceId,
      status: "draft",
      origin: "opportunity",
      "content.body": o.draft.body,
      $expr: { $eq: ["$createdAt", "$updatedAt"] },
    });
    // Cleared even when the draft was kept: it's the user's own post now, and this doesn't look at it again.
    await Opportunity.updateOne({ _id: o._id }, { $set: { linkedDraftId: null } });
  }
}

module.exports = {
  processWorkspace,
  removeUnusedDrafts,
  dailyCapOf,
  DRAFTS_PER_RUN,
  READY_PER_RUN,
  MAX_DRAFT_ATTEMPTS,
};
