/**
 * Dates as the business sees them, in its IANA time zone (F11, #24.2).
 * A "ymd" is a calendar date string, "YYYY-MM-DD", with no time zone of its own.
 */
const DAY_MS = 24 * 60 * 60 * 1000;

/** The zone if Intl knows it, otherwise "UTC". */
function validTimeZone(timeZone) {
  const candidate = String(timeZone || "UTC").trim() || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch {
    return "UTC";
  }
}

/** The calendar date of `date` in `timeZone`. */
function localYmd(date, timeZone) {
  // Built from the parts, so it doesn't depend on how a locale orders a date.
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: validTimeZone(timeZone),
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

const parseYmd = (ymd) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return { y, m, d };
};

/** ymd plus `days` (negative to go back). */
function addDays(ymd, days) {
  const { y, m, d } = parseYmd(ymd);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Whole days from ymd `a` to ymd `b` (b − a). */
function daysBetween(a, b) {
  const pa = parseYmd(a);
  const pb = parseYmd(b);
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / DAY_MS);
}

/** 0 = Sunday … 6 = Saturday. */
function weekday(ymd) {
  const { y, m, d } = parseYmd(ymd);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** How far `timeZone`'s clock is ahead of UTC at `date`, in ms. */
function offsetMs(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** The last moment of ymd in `timeZone`, as a Date. */
function endOfLocalDay(ymd, timeZone) {
  const tz = validTimeZone(timeZone);
  const { y, m, d } = parseYmd(ymd);
  const wall = Date.UTC(y, m - 1, d, 23, 59, 59, 999);
  let guess = wall - offsetMs(new Date(wall), tz);
  guess = wall - offsetMs(new Date(guess), tz); // again, in case the offset changes that day
  return new Date(guess);
}

module.exports = { DAY_MS, validTimeZone, localYmd, addDays, daysBetween, weekday, endOfLocalDay };
