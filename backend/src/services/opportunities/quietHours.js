/**
 * Quiet hours (F11, #24.3): when a business doesn't want nudges, checked on
 * the business's own clock. Settings are { enabled, start: "HH:MM",
 * end: "HH:MM", timeZone }. A start later than the end crosses midnight
 * ("22:00"–"08:00" is quiet from 10pm until 8am the next morning). The same
 * start and end means no quiet time at all.
 */
const { validTimeZone, localYmd, localMinutes, addDays, zonedTime } = require("./localDate");

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "08:30" → 510, or null if it isn't a 24-hour HH:MM time. */
function toMinutes(hhmm) {
  const match = HHMM.exec(String(hhmm || ""));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** The settings as numbers, or null when quiet hours are off or don't make sense. */
function window(quietHours) {
  if (!quietHours?.enabled) return null;
  const start = toMinutes(quietHours.start);
  const end = toMinutes(quietHours.end);
  if (start === null || end === null || start === end) return null;
  return { start, end, timeZone: validTimeZone(quietHours.timeZone) };
}

/** Whether `now` falls in the quiet hours. */
function isQuiet(quietHours, now) {
  const w = window(quietHours);
  if (!w) return false;
  const m = localMinutes(now, w.timeZone);
  return w.start < w.end ? m >= w.start && m < w.end : m >= w.start || m < w.end;
}

/** The first moment a nudge may go out: `now`, or when the quiet hours end. */
function nextSendTime(quietHours, now) {
  if (!isQuiet(quietHours, now)) return now;
  const w = window(quietHours);
  const today = localYmd(now, w.timeZone);
  // Before the end time on the clock, it ends today; otherwise (late evening of a period crossing midnight) tomorrow.
  const endDay = localMinutes(now, w.timeZone) < w.end ? today : addDays(today, 1);
  return zonedTime(endDay, w.end, w.timeZone);
}

module.exports = { toMinutes, isQuiet, nextSendTime };
