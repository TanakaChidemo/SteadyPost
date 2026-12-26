const holidays = require("../src/services/opportunities/holidays");
const { localYmd, endOfLocalDay, addDays } = require("../src/services/opportunities/localDate");
const {
  TRIGGERS,
  CALENDAR_LEAD_DAYS,
  calendarMoments,
  performanceSpikes,
  postingGap,
  median,
} = require("../src/services/opportunities/triggers");

/**
 * F11 (#24.2) acceptance bar: each trigger fires when it should and not when
 * it shouldn't, including fewer than 5 posts, stale metrics and a day that has
 * passed. These are the pure trigger functions; opportunityJob.test.js covers
 * the run, the duplicate checks and the endpoint.
 */
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe("holiday dates", () => {
  it("works out Easter and the days that move with it", () => {
    expect(holidays.easterSunday(2026)).toBe("2026-04-05");
    expect(holidays.easterSunday(2027)).toBe("2027-03-28");
    expect(holidays.dateOf(holidays.DAYS.mothering_sunday, 2027)).toBe("2027-03-07");
    expect(holidays.dateOf(holidays.DAYS.pancake_day, 2027)).toBe("2027-02-09");
  });

  it("works out nth and last weekdays, and days after them", () => {
    expect(holidays.dateOf(holidays.DAYS.us_thanksgiving, 2026)).toBe("2026-11-26");
    expect(holidays.dateOf(holidays.DAYS.black_friday, 2026)).toBe("2026-11-27");
    expect(holidays.dateOf(holidays.DAYS.cyber_monday, 2026)).toBe("2026-11-30");
    expect(holidays.dateOf(holidays.DAYS.mothers_day_may, 2027)).toBe("2027-05-09");
    expect(holidays.dateOf(holidays.DAYS.gb_spring_bank_holiday, 2027)).toBe("2027-05-31");
    expect(holidays.dateOf(holidays.DAYS.ca_thanksgiving, 2027)).toBe("2027-10-11");
  });

  it("only lists days that exist, for every country", () => {
    for (const [code, country] of Object.entries(holidays.COUNTRIES)) {
      for (const id of country.days) expect([code, id, Boolean(holidays.DAYS[id])]).toEqual([code, id, true]);
    }
    for (const id of holidays.DEFAULT_DAYS) expect(holidays.DAYS[id]).toBeDefined();
  });

  it("reads the profile's free-text country", () => {
    expect(holidays.countryCode("United Kingdom")).toBe("GB");
    expect(holidays.countryCode(" u.k. ")).toBe("GB");
    expect(holidays.countryCode("The United States")).toBe("US");
    expect(holidays.countryCode("  The  United States  ")).toBe("US");
    expect(holidays.countryCode("zimbabwe")).toBe("ZW");
    expect(holidays.countryCode("Atlantis")).toBeNull();
    expect(holidays.countryCode("")).toBeNull();
  });

  it("lists days across a new year, in order", () => {
    const days = holidays.holidaysBetween("UK", "2026-12-24", "2027-01-01").map((d) => d.id);
    expect(days).toEqual(["christmas_eve", "christmas_day", "boxing_day", "new_years_eve", "new_years_day"]);
  });
});

describe("local dates", () => {
  it("knows the business's date, not the server's", () => {
    const now = new Date("2026-12-24T23:30:00Z");
    expect(localYmd(now, "UTC")).toBe("2026-12-24");
    expect(localYmd(now, "Pacific/Auckland")).toBe("2026-12-25");
    expect(localYmd(now, "Not/AZone")).toBe("2026-12-24"); // falls back to UTC
  });

  it("ends a day at local midnight, including on a clock-change day", () => {
    expect(endOfLocalDay("2026-12-25", "UTC").toISOString()).toBe("2026-12-25T23:59:59.999Z");
    expect(endOfLocalDay("2026-12-25", "Africa/Harare").toISOString()).toBe("2026-12-25T21:59:59.999Z");
    // Clocks go back on 2026-10-25 in London: the day ends at 23:59:59.999 GMT.
    expect(endOfLocalDay("2026-10-25", "Europe/London").toISOString()).toBe("2026-10-25T23:59:59.999Z");
    expect(endOfLocalDay("2026-07-01", "Europe/London").toISOString()).toBe("2026-07-01T22:59:59.999Z");
  });
});

describe("calendar moment", () => {
  const at = (iso) => new Date(iso);
  const ids = (list) => list.map((c) => c.sourceReference.entityId);

  it("fires from a few days before the day, until the day itself", () => {
    const early = calendarMoments({ country: "GB", timeZone: "UTC", now: at(`${addDays("2026-12-25", -CALENDAR_LEAD_DAYS - 1)}T12:00:00Z`) });
    expect(ids(early)).not.toContain("GB:christmas_day");

    const inLead = calendarMoments({ country: "GB", timeZone: "UTC", now: at(`${addDays("2026-12-25", -CALENDAR_LEAD_DAYS)}T12:00:00Z`) });
    expect(ids(inLead)).toContain("GB:christmas_day");

    const onTheDay = calendarMoments({ country: "GB", timeZone: "UTC", now: at("2026-12-25T18:00:00Z") });
    const christmas = onTheDay.find((c) => c.sourceReference.entityId === "GB:christmas_day");
    expect(christmas).toMatchObject({
      triggerType: TRIGGERS.CALENDAR,
      dedupeKey: "calendar_moment:holiday:christmas_day:2026-12-25",
    });
    expect(christmas.expiresAt.toISOString()).toBe("2026-12-25T23:59:59.999Z");
    expect(christmas.sourceReference.snippet).toBe("Christmas Day, 2026-12-25 (today)");
    const boxing = onTheDay.find((c) => c.sourceReference.entityId === "GB:boxing_day");
    expect(boxing.sourceReference.snippet).toBe("Boxing Day, 2026-12-26 (tomorrow)");
  });

  it("doesn't fire for a day that has passed", () => {
    const after = calendarMoments({ country: "GB", timeZone: "UTC", now: at("2026-12-26T00:30:00Z") });
    expect(ids(after)).not.toContain("GB:christmas_day");
    expect(ids(after)).toContain("GB:boxing_day");
  });

  it("goes by the business's time zone", () => {
    // 2026-12-25 23:30 UTC is already Boxing Day in Auckland, so Christmas has passed there.
    const now = at("2026-12-25T23:30:00Z");
    expect(ids(calendarMoments({ country: "NZ", timeZone: "UTC", now }))).toContain("NZ:christmas_day");
    expect(ids(calendarMoments({ country: "NZ", timeZone: "Pacific/Auckland", now }))).not.toContain("NZ:christmas_day");
  });

  it("only uses the country's own days, and a short default list for an unknown country", () => {
    const july = at("2026-06-30T12:00:00Z");
    expect(ids(calendarMoments({ country: "USA", timeZone: "UTC", now: july }))).toContain("US:us_independence_day");
    expect(ids(calendarMoments({ country: "Canada", timeZone: "UTC", now: july }))).toContain("CA:ca_canada_day");
    expect(ids(calendarMoments({ country: "Kenya", timeZone: "UTC", now: july }))).not.toContain("KE:us_independence_day");
    const nye = at("2026-12-29T12:00:00Z");
    expect(ids(calendarMoments({ country: "", timeZone: "UTC", now: nye }))).toEqual(["DEFAULT:new_years_eve", "DEFAULT:new_years_day"]);
  });
});

describe("performance spike", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  const post = (id, daysAgo) => ({
    id,
    channel: "instagram",
    publishedAt: new Date(now.getTime() - daysAgo * DAY),
    content: { title: `Post ${id}`, body: "Fresh bread" },
  });
  // likes count 1 point each in computeActualEngagementScore.
  const metric = (likes, hoursAgo = 2) => ({ likes, captureTime: new Date(now.getTime() - hoursAgo * HOUR) });

  function workspace(scores, { hoursAgo = 2 } = {}) {
    const posts = scores.map((_, i) => post(`p${i}`, i + 1));
    const latestMetrics = new Map(scores.map((s, i) => [`p${i}`, metric(s, i === 0 ? hoursAgo : 30)]));
    return { posts, latestMetrics, now };
  }

  it("fires for a post at least 2× the median, with fresh metrics", () => {
    const found = performanceSpikes(workspace([25, 10, 10, 12, 8]));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      triggerType: TRIGGERS.SPIKE,
      targetChannel: "instagram",
      sourceReference: { entityType: "post", entityId: "p0" },
    });
    expect(found[0].dedupeKey).toBe("performance_spike:post:p0:2026-12-19");
    expect(found[0].expiresAt.getTime()).toBe(now.getTime() + 3 * DAY);
  });

  it("doesn't fire with fewer than 5 scored posts", () => {
    expect(performanceSpikes(workspace([100, 10, 10, 10]))).toEqual([]);
    // A fifth post without metrics doesn't count either.
    const ws = workspace([100, 10, 10, 10]);
    ws.posts.push(post("unscored", 2));
    expect(performanceSpikes(ws)).toEqual([]);
  });

  it("doesn't fire when the spiking post's metrics are older than 48 hours", () => {
    expect(performanceSpikes(workspace([25, 10, 10, 12, 8], { hoursAgo: 49 }))).toEqual([]);
    expect(performanceSpikes(workspace([25, 10, 10, 12, 8], { hoursAgo: 47 }))).toHaveLength(1);
  });

  it("doesn't fire just below 2× the median, or when the median is 0", () => {
    expect(performanceSpikes(workspace([19, 10, 10, 12, 8]))).toEqual([]);
    expect(performanceSpikes(workspace([20, 10, 10, 12, 8]))).toHaveLength(1);
    expect(performanceSpikes(workspace([5, 0, 0, 0, 0]))).toEqual([]);
  });

  it("only counts posts published in the last 30 days", () => {
    const ws = workspace([25, 10, 10, 12, 8]);
    ws.posts[4].publishedAt = new Date(now.getTime() - 31 * DAY);
    expect(performanceSpikes(ws)).toEqual([]); // only 4 left in the window
  });

  it("takes the middle value, or the average of the two middle ones", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe("posting gap", () => {
  const now = new Date("2026-12-20T12:00:00Z"); // a Sunday
  const daysAgo = (n) => new Date(now.getTime() - n * DAY);
  const base = { hasUpcomingPost: false, workspaceCreatedAt: daysAgo(100), gapDays: 7, timeZone: "UTC", now };

  it("fires after 7 days with nothing published and nothing coming up", () => {
    const gap = postingGap({ ...base, lastPublishedAt: daysAgo(7) });
    expect(gap).toMatchObject({
      triggerType: TRIGGERS.GAP,
      dedupeKey: "posting_gap:no_recent_post:2026-12-13:1",
      sourceReference: { entityType: "workspace", entityId: "no_recent_post" },
    });
    expect(gap.expiresAt.toISOString()).toBe("2026-12-26T23:59:59.999Z");
  });

  it("fires again only after another full gap, never more often", () => {
    // The same last post, checked on later days: one key through days 7 to 13, the next round from day 14.
    const lastPublishedAt = daysAgo(7);
    const on = (days) => postingGap({ ...base, lastPublishedAt, now: new Date(now.getTime() + days * DAY) }).dedupeKey;
    const first = "posting_gap:no_recent_post:2026-12-13:1";
    expect(on(0)).toBe(first);
    expect(on(1)).toBe(first);
    expect(on(6)).toBe(first);
    expect(on(7)).toBe("posting_gap:no_recent_post:2026-12-13:2");
    expect(on(13)).toBe("posting_gap:no_recent_post:2026-12-13:2");
    expect(on(14)).toBe("posting_gap:no_recent_post:2026-12-13:3");
  });

  it("follows the workspace's own number of days", () => {
    expect(postingGap({ ...base, gapDays: 10, lastPublishedAt: daysAgo(8) }).dedupeKey).toMatch(/^posting_gap:empty_week:/);
    expect(postingGap({ ...base, gapDays: 3, lastPublishedAt: daysAgo(3) }).dedupeKey).toBe("posting_gap:no_recent_post:2026-12-17:1");
  });

  it("doesn't fire when a post is coming up in the next 7 days", () => {
    expect(postingGap({ ...base, lastPublishedAt: daysAgo(30), hasUpcomingPost: true })).toBeNull();
  });

  it("nudges about an empty week once per week when the last post was recent", () => {
    const gap = postingGap({ ...base, lastPublishedAt: daysAgo(2) });
    expect(gap.dedupeKey).toBe("posting_gap:empty_week:2026-12-14"); // that week's Monday
    expect(gap.sourceReference.entityId).toBe("empty_week");
    expect(gap.expiresAt.toISOString()).toBe("2026-12-20T23:59:59.999Z");
    const nextDay = postingGap({ ...base, lastPublishedAt: daysAgo(2), now: new Date(now.getTime() + DAY) });
    expect(nextDay.dedupeKey).toBe("posting_gap:empty_week:2026-12-21");
  });

  it("counts a new workspace's gap from when it was made", () => {
    expect(postingGap({ ...base, lastPublishedAt: null, workspaceCreatedAt: daysAgo(3) })).toBeNull();
    const gap = postingGap({ ...base, lastPublishedAt: null, workspaceCreatedAt: daysAgo(7) });
    expect(gap.dedupeKey).toBe("posting_gap:no_recent_post:2026-12-13:1");
    expect(gap.sourceReference.snippet).toMatch(/Nothing published yet/);
  });
});
