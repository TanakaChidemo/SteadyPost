/**
 * What the opportunity messages and their buttons both need to know about a
 * suggested post (F11, #24.4): what it says, which account it would go out
 * from, when, and why it was suggested. The message and the tap work these
 * out the same way, so what's approved is what was shown.
 */
const crypto = require("crypto");
const socialAccountModel = require("../../models/socialAccount.model");
const { contentHashOf } = require("../../models/approvalLink.model");
const { normalizeChannel } = require("../campaignPlanner.service");
const { isGbpAccount, isGbpListingVerified } = require("../../utils/gbpValidation");
const { validTimeZone, localYmd, daysBetween } = require("./localDate");
const { TRIGGERS } = require("./triggers");
const { occasionOf } = require("./drafting");

const CHANNEL_LABELS = {
  facebook: "Facebook",
  instagram: "Instagram",
  gbp: "Google Business Profile",
  linkedin: "LinkedIn",
  twitter: "X",
};
const channelLabel = (channel) => CHANNEL_LABELS[normalizeChannel(channel)] || String(channel || "social");

/** A fingerprint of the post as shown: its content, time and accounts. If it changes, the buttons stop working. */
function fingerprint(post) {
  const accounts = JSON.stringify([post.socialAccountId || null, post.targetAccountIds || []]);
  return crypto.createHash("sha256").update(`${contentHashOf(post)}:${accounts}`).digest("hex");
}

/**
 * The connected account the post would go out from: { account }, or
 * { problem: { code, text } } when a tap can't publish it. An account is always
 * chosen here: without one, publishing falls back to a simulator and says it worked.
 *
 * A tap passes `shownAccountId`, the externalAccountId its message named: only that
 * account will do, however many others are connected since. Connecting the same one
 * again counts as the same account.
 */
async function publishTarget(post, { shownAccountId } = {}) {
  const label = channelLabel(post.channel);
  const channel = normalizeChannel(post.channel);
  const connected = (await socialAccountModel.list({ workspaceId: post.workspaceId })).filter(
    (a) => normalizeChannel(a.platform) === channel
  );
  const targets = post.targetAccountIds || [];
  if (!post.socialAccountId && targets.length > 1) {
    return { problem: { code: "SEVERAL_ACCOUNTS", text: "This post is for several accounts, so approve it in SteadyPost." } };
  }
  const wanted = post.socialAccountId || targets[0] || null;
  const allowed = shownAccountId === undefined ? connected : connected.filter((a) => a.externalAccountId === shownAccountId);
  const account = wanted ? allowed.find((a) => a.id === wanted) : allowed[0];
  if (!account) {
    return { problem: { code: "NO_ACCOUNT", text: `The ${label} account for this post isn't connected any more. Connect it in SteadyPost first.` } };
  }
  if (isGbpAccount(account) && !isGbpListingVerified(account)) {
    return { problem: { code: "UNVERIFIED", text: "Your Google Business Profile listing isn't verified yet, so it can't be posted to." } };
  }
  if (channel === "instagram" && !(post.content?.mediaUrls || []).length) {
    return { problem: { code: "NEEDS_PHOTO", text: "Instagram posts need a photo. Add one in SteadyPost first." } };
  }
  return { account };
}

/**
 * When an approval at `now` sends it out: #19's recommended slot, or `now` if
 * there's none, it has passed, or it falls after the occasion the post is for.
 */
function publishTime(opportunity, now) {
  const slot = opportunity.scoreBreakdown?.recommendedSlot ? new Date(opportunity.scoreBreakdown.recommendedSlot) : null;
  if (!slot || slot <= now) return now;
  const tooLate =
    opportunity.triggerType === TRIGGERS.CALENDAR && opportunity.expiresAt && slot > new Date(opportunity.expiresAt);
  return tooLate ? now : slot;
}

/** "Wed 6 Jan, 09:00 GMT", on the business's clock. */
function formatWhen(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: validTimeZone(timeZone),
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZoneName: "short",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  );
  return `${parts.weekday} ${parts.day} ${parts.month}, ${parts.hour}:${parts.minute} ${parts.timeZoneName}`;
}

/** "on Facebook (Rosie's Bakery) on Wed 6 Jan, 09:00 GMT", or "... straight away". */
function whereAndWhen({ post, account, at, now, timeZone }) {
  const when = at > now ? `on ${formatWhen(at, timeZone)}` : "straight away";
  return `on ${channelLabel(post.channel)} (${account.displayName}) ${when}`;
}

/** Why it was suggested, as of `now`: the stored snippet's own countdown goes stale while a nudge waits. */
function reasonFor(opportunity, { now, timeZone }) {
  const { entityId, snippet = "" } = opportunity.sourceReference || {};
  switch (opportunity.triggerType) {
    case TRIGGERS.CALENDAR: {
      const { name } = occasionOf(snippet);
      const day = /, (\d{4}-\d{2}-\d{2})\b/.exec(snippet)?.[1];
      const days = day ? daysBetween(localYmd(now, validTimeZone(timeZone)), day) : null;
      if (days === null || days < 0) return name ? `Coming up: ${name}.` : "There's an occasion coming up.";
      return `${name} is ${days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`}.`;
    }
    case TRIGGERS.SPIKE: {
      const times = /\((\d+(?:\.\d+)?)×\)/.exec(snippet)?.[1];
      return `One of your recent posts is doing much better than usual${times ? ` (${times}× your typical score)` : ""}. Here's a follow-up.`;
    }
    case TRIGGERS.GAP:
      if (entityId === "empty_week") return "You have nothing scheduled for the coming week.";
      if (snippet.startsWith("Nothing published yet")) return "You haven't published a post yet.";
      return "It's been a while since your last post.";
    default:
      return "Here's something worth posting about.";
  }
}

module.exports = { channelLabel, fingerprint, publishTarget, publishTime, formatWhen, whereAndWhen, reasonFor };
