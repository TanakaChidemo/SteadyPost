/**
 * The three Phase 1 opportunity triggers (F11, #24.2). Each one is a plain
 * function of data already loaded and the time `now`, so it can be tested
 * without a database. Each returns candidates:
 *   { triggerType, dedupeKey, expiresAt, sourceReference, targetChannel? }
 *
 * dedupeKey is "<trigger type>:<source>:<date>", and is unique per workspace,
 * so running the job again never makes the same opportunity twice.
 */
const { computeActualEngagementScore } = require("../prediction/engagementScore");
const { DAY_MS, localYmd, addDays, daysBetween, weekday, endOfLocalDay } = require("./localDate");
const { holidaysBetween, countryCode } = require("./holidays");

const TRIGGERS = Object.freeze({
  CALENDAR: "calendar_moment",
  SPIKE: "performance_spike",
  GAP: "posting_gap",
});

// Calendar moments: nudge from this many days before the day, until the day itself.
const CALENDAR_LEAD_DAYS = 5;

// Performance spikes.
const SPIKE_WINDOW_DAYS = 30; // posts published in this window make up the median
const SPIKE_MULTIPLIER = 2; // a spike scores at least this many times the median
const SPIKE_MIN_SCORED_POSTS = 5; // fewer than this and the median means too little
const SPIKE_FRESH_HOURS = 48; // the spiking post's metrics must be this recent
const SPIKE_LIFETIME_DAYS = 3; // a follow-up after this is no longer timely

// Posting gaps.
const DEFAULT_GAP_DAYS = 7;
const UPCOMING_DAYS = 7; // "an empty slot in the next 7 days"

const whenFrom = (days) => (days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`);

const snippetOf = (text, max = 140) => {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};

/**
 * Calendar moment: a day from the business's country list (holidays.js) that's
 * at most CALENDAR_LEAD_DAYS away, or today. It expires at the end of the day,
 * in the business's time zone. A day that has passed never fires.
 */
function calendarMoments({ country, timeZone, now }) {
  const today = localYmd(now, timeZone);
  const code = countryCode(country) || "DEFAULT";
  return holidaysBetween(country, today, addDays(today, CALENDAR_LEAD_DAYS)).map((day) => ({
    triggerType: TRIGGERS.CALENDAR,
    dedupeKey: `${TRIGGERS.CALENDAR}:holiday:${day.id}:${day.date}`,
    expiresAt: endOfLocalDay(day.date, timeZone),
    sourceReference: {
      entityType: "holiday",
      entityId: `${code}:${day.id}`,
      snippet: `${day.name}, ${day.date} (${whenFrom(daysBetween(today, day.date))})`,
    },
  }));
}

/**
 * The one place a post's actual engagement score is read for spikes: #22's
 * computeActualEngagementScore on the post's latest metrics.
 */
const engagementScoreOf = (metric) => computeActualEngagementScore(metric);

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Performance spike: a post published in the last 30 days whose latest
 * metrics score at least 2× the median of the workspace's scored posts from
 * those 30 days (the post itself included).
 *
 * - Needs at least 5 scored posts; a post without metrics doesn't count.
 * - The spiking post's latest metrics must have been captured in the last
 *   48 hours, so a follow-up rides a spike that's still happening. The median
 *   uses every scored post's latest metrics, however old.
 * - A median of 0 never makes a spike (anything would be "2× of nothing").
 *
 * posts: [{ id, channel, publishedAt, content }]; latestMetrics: Map postId → metric.
 */
function performanceSpikes({ posts, latestMetrics, now }) {
  const windowStart = now.getTime() - SPIKE_WINDOW_DAYS * DAY_MS;
  const scored = posts
    .filter((p) => p.publishedAt && new Date(p.publishedAt).getTime() >= windowStart)
    .filter((p) => latestMetrics.has(p.id))
    .map((p) => ({ post: p, metric: latestMetrics.get(p.id), score: engagementScoreOf(latestMetrics.get(p.id)) }));
  if (scored.length < SPIKE_MIN_SCORED_POSTS) return [];

  const typical = median(scored.map((s) => s.score));
  if (!(typical > 0)) return [];

  const freshFrom = now.getTime() - SPIKE_FRESH_HOURS * 60 * 60 * 1000;
  return scored
    .filter((s) => s.score >= SPIKE_MULTIPLIER * typical)
    .filter((s) => new Date(s.metric.captureTime).getTime() >= freshFrom)
    .map(({ post, score }) => ({
      triggerType: TRIGGERS.SPIKE,
      dedupeKey: `${TRIGGERS.SPIKE}:post:${post.id}:${new Date(post.publishedAt).toISOString().slice(0, 10)}`,
      expiresAt: new Date(now.getTime() + SPIKE_LIFETIME_DAYS * DAY_MS),
      targetChannel: post.channel || null,
      sourceReference: {
        entityType: "post",
        entityId: post.id,
        snippet: snippetOf(
          `Scored ${score} against a typical ${typical} (${(score / typical).toFixed(1)}×): ` +
            // "Untitled Post" is the model's default title, so it says nothing about the post.
            `${post.content?.title && post.content.title !== "Untitled Post" ? post.content.title : ""} ${post.content?.body || ""}`
        ),
      },
    }));
}

/**
 * Posting gap: the one place the gap is decided, for #18 to take over.
 * At most one of these, and nothing when a post is coming up in the next 7 days:
 *
 * - "no_recent_post": nothing published for `gapDays` days (counted from the
 *   last published post, or from when the workspace was made if it has none).
 *   Fires again after each further `gapDays` of silence, never more often.
 * - "empty_week": something was published recently, but nothing is scheduled
 *   in the next 7 days. At most once per week (Monday to Sunday, local time).
 *
 * lastPublishedAt is a Date or null. hasUpcomingPost is true when a post is
 * on its way out: due in the next 7 days, waiting for approval, approved
 * without a time, or being published now.
 */
function postingGap({ lastPublishedAt, hasUpcomingPost = false, workspaceCreatedAt, gapDays = DEFAULT_GAP_DAYS, timeZone, now }) {
  if (hasUpcomingPost) return null;
  const days = Number.isInteger(gapDays) && gapDays > 0 ? gapDays : DEFAULT_GAP_DAYS;
  const since = lastPublishedAt || workspaceCreatedAt;
  if (!since) return null;

  const today = localYmd(now, timeZone);
  const sinceYmd = localYmd(since, timeZone);
  const quietDays = daysBetween(sinceYmd, today);

  if (quietDays >= days) {
    const round = Math.floor(quietDays / days); // 1 at the first gap, 2 after another `days`, …
    return {
      triggerType: TRIGGERS.GAP,
      dedupeKey: `${TRIGGERS.GAP}:no_recent_post:${sinceYmd}:${round}`,
      expiresAt: endOfLocalDay(addDays(sinceYmd, (round + 1) * days - 1), timeZone),
      sourceReference: {
        entityType: "workspace",
        entityId: "no_recent_post",
        snippet: lastPublishedAt
          ? `Nothing published for ${quietDays} days, and nothing scheduled for the next ${UPCOMING_DAYS}.`
          : `Nothing published yet, ${quietDays} days in, and nothing scheduled for the next ${UPCOMING_DAYS}.`,
      },
    };
  }

  if (!lastPublishedAt) return null; // a new workspace gets its first nudge at `days`
  const monday = addDays(today, -((weekday(today) + 6) % 7));
  return {
    triggerType: TRIGGERS.GAP,
    dedupeKey: `${TRIGGERS.GAP}:empty_week:${monday}`,
    expiresAt: endOfLocalDay(addDays(monday, 6), timeZone),
    sourceReference: {
      entityType: "workspace",
      entityId: "empty_week",
      snippet: `Nothing scheduled for the next ${UPCOMING_DAYS} days.`,
    },
  };
}

module.exports = {
  TRIGGERS,
  CALENDAR_LEAD_DAYS,
  SPIKE_WINDOW_DAYS,
  SPIKE_MULTIPLIER,
  SPIKE_MIN_SCORED_POSTS,
  SPIKE_FRESH_HOURS,
  DEFAULT_GAP_DAYS,
  UPCOMING_DAYS,
  calendarMoments,
  engagementScoreOf,
  median,
  performanceSpikes,
  postingGap,
};
