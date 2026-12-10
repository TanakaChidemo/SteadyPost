import {
  startOfWeek,
  endOfWeek,
  eachDayOfInterval,
  format,
  isValid,
  addDays,
  isSameDay,
} from "date-fns";

/**
 * Formats a Date or ISO string as a local YYYY-MM-DD key.
 */
export function toDayKey(dateInput) {
  if (!dateInput) return null;
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (!isValid(d)) return null;
  return format(d, "yyyy-MM-dd");
}

/**
 * Formats a Date or ISO string for `<input type="date">`.
 */
export function toDateInputValue(dateInput) {
  return toDayKey(dateInput) || "";
}

/**
 * Formats a Date or ISO string for `<input type="datetime-local">` in local time.
 */
export function toDateTimeLocalValue(dateInput) {
  if (!dateInput) return "";
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (!isValid(d)) return "";
  return format(d, "yyyy-MM-dd'T'HH:mm");
}

/**
 * Returns default campaign start (tomorrow) and end (+durationDays - 1) as YYYY-MM-DD strings.
 */
export function getDefaultDateRange(durationDays = 7, baseDate = new Date()) {
  const start = addDays(baseDate, 1);
  const end = addDays(start, Math.max(0, durationDays - 1));
  return {
    startDate: format(start, "yyyy-MM-dd"),
    endDate: format(end, "yyyy-MM-dd"),
  };
}

/**
 * Builds calendar grid cells (Sunday -> Saturday rows) covering the campaign date window
 * (or the date span of its scheduled posts if dates are missing).
 */
export function buildCalendarDays(startDate, endDate, posts = []) {
  const candidates = [];
  if (startDate) {
    const s = new Date(startDate);
    if (isValid(s)) candidates.push(s);
  }
  if (endDate) {
    const e = new Date(endDate);
    if (isValid(e)) candidates.push(e);
  }
  for (const post of posts) {
    if (post?.scheduledAt) {
      const p = new Date(post.scheduledAt);
      if (isValid(p)) candidates.push(p);
    }
  }

  let rangeStart;
  let rangeEnd;
  if (candidates.length === 0) {
    const now = new Date();
    rangeStart = now;
    rangeEnd = addDays(now, 6);
  } else {
    candidates.sort((a, b) => a.getTime() - b.getTime());
    rangeStart = candidates[0];
    rangeEnd = candidates[candidates.length - 1];
  }

  const gridStart = startOfWeek(rangeStart, { weekStartsOn: 0 });
  const gridEnd = endOfWeek(rangeEnd, { weekStartsOn: 0 });
  const startKey = toDayKey(rangeStart);
  const endKey = toDayKey(rangeEnd);
  const today = new Date();

  return eachDayOfInterval({ start: gridStart, end: gridEnd }).map((date) => {
    const key = format(date, "yyyy-MM-dd");
    const inCampaignRange = key >= startKey && key <= endKey;
    return {
      date,
      key,
      dayNumber: format(date, "d"),
      monthShort: format(date, "MMM"),
      weekdayShort: format(date, "EEE"),
      inCampaignRange,
      isToday: isSameDay(date, today),
    };
  });
}

/**
 * Groups posts by local YYYY-MM-DD day key, preserving chronological order within each day.
 */
export function groupPostsByDay(posts = []) {
  const byDay = {};
  const unscheduled = [];

  const sorted = [...posts].sort((a, b) => {
    const at = a?.scheduledAt ? new Date(a.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
    const bt = b?.scheduledAt ? new Date(b.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
    return at - bt;
  });

  for (const post of sorted) {
    const key = toDayKey(post?.scheduledAt);
    if (!key) {
      unscheduled.push(post);
    } else {
      if (!byDay[key]) byDay[key] = [];
      byDay[key].push(post);
    }
  }

  return { byDay, unscheduled };
}

/**
 * Computes completion percentage (approved, scheduled, publishing, or published) for a campaign.
 */
export function computeCampaignProgress(postStats) {
  const total = Number(postStats?.total || 0);
  if (total <= 0) return 0;
  const ready =
    Number(postStats.approved || 0) +
    Number(postStats.scheduled || 0) +
    Number(postStats.publishing || 0) +
    Number(postStats.published || 0);
  return Math.min(100, Math.round((ready / total) * 100));
}
