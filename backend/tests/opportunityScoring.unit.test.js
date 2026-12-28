const { isQuiet, nextSendTime, toMinutes } = require("../src/services/opportunities/quietHours");
const scoring = require("../src/services/opportunities/scoring");
const { topicFor } = require("../src/services/opportunities/drafting");

/** F11 (#24.3): quiet hours, the relevance score and the feedback rule. */
describe("quiet hours", () => {
  const overnight = { enabled: true, start: "22:00", end: "08:00", timeZone: "Africa/Harare" }; // UTC+2

  it("reads 24-hour times and refuses anything else", () => {
    expect(toMinutes("08:30")).toBe(510);
    expect(toMinutes("00:00")).toBe(0);
    for (const bad of ["24:00", "8:30", "08:60", "", null, "noon"]) expect(toMinutes(bad)).toBeNull();
  });

  it("is quiet across midnight on the business's own clock, and says when it ends", () => {
    const cases = [
      // [UTC time, quiet?, next send time]
      ["2026-07-01T19:59:00Z", false, "2026-07-01T19:59:00.000Z"], // 21:59 local
      ["2026-07-01T20:00:00Z", true, "2026-07-02T06:00:00.000Z"], // 22:00 local: until 08:00 tomorrow
      ["2026-07-01T23:30:00Z", true, "2026-07-02T06:00:00.000Z"], // 01:30 local, after midnight: until 08:00 today
      ["2026-07-02T05:59:00Z", true, "2026-07-02T06:00:00.000Z"],
      ["2026-07-02T06:00:00Z", false, "2026-07-02T06:00:00.000Z"], // 08:00 local: over
    ];
    for (const [at, quiet, next] of cases) {
      const now = new Date(at);
      expect([at, isQuiet(overnight, now)]).toEqual([at, quiet]);
      expect([at, nextSendTime(overnight, now).toISOString()]).toEqual([at, next]);
    }
  });

  it("handles a quiet period within one day", () => {
    const lunch = { enabled: true, start: "12:00", end: "14:00", timeZone: "UTC" };
    expect(isQuiet(lunch, new Date("2026-07-01T11:59:00Z"))).toBe(false);
    expect(nextSendTime(lunch, new Date("2026-07-01T13:00:00Z")).toISOString()).toBe("2026-07-01T14:00:00.000Z");
    expect(isQuiet(lunch, new Date("2026-07-01T14:00:00Z"))).toBe(false);
  });

  it("gives the same answer in different zones for the same local time", () => {
    const at = (timeZone) => ({ ...overnight, timeZone });
    // 23:00 in each place.
    expect(isQuiet(at("Pacific/Auckland"), new Date("2026-07-01T11:00:00Z"))).toBe(true); // UTC+12 in July
    expect(isQuiet(at("America/New_York"), new Date("2026-07-02T03:00:00Z"))).toBe(true); // UTC−4
    // Noon in each.
    expect(isQuiet(at("Pacific/Auckland"), new Date("2026-07-01T00:00:00Z"))).toBe(false);
    expect(isQuiet(at("America/New_York"), new Date("2026-07-01T16:00:00Z"))).toBe(false);
    // Auckland's quiet hours end at 08:00 Auckland time (20:00 UTC the day before).
    expect(nextSendTime(at("Pacific/Auckland"), new Date("2026-07-01T11:00:00Z")).toISOString()).toBe("2026-07-01T20:00:00.000Z");
  });

  it("ends at the right moment on the night the clocks change", () => {
    // London goes from GMT to BST at 01:00 UTC on 2026-03-29; 08:00 that morning is 07:00 UTC.
    const london = { ...overnight, timeZone: "Europe/London" };
    expect(nextSendTime(london, new Date("2026-03-28T23:00:00Z")).toISOString()).toBe("2026-03-29T07:00:00.000Z");
  });

  it("is never quiet when off, when start and end are the same, or when the times aren't valid", () => {
    const now = new Date("2026-07-01T21:00:00Z");
    expect(isQuiet({ ...overnight, enabled: false }, now)).toBe(false);
    expect(isQuiet({ ...overnight, end: "22:00" }, now)).toBe(false);
    expect(isQuiet({ ...overnight, start: "late" }, now)).toBe(false);
    expect(isQuiet(null, now)).toBe(false);
  });
});

describe("relevance score", () => {
  const calendar = (id) => ({ triggerType: "calendar_moment", targetChannel: "instagram", sourceReference: { entityId: `GB:${id}` } });

  it("is weight × fit × engagement", () => {
    expect(scoring.relevance({ weight: 0.8, fit: 0.9, engagement: 0.6 })).toEqual({ weight: 0.8, fit: 0.9, engagement: 0.6, score: 0.432 });
  });

  it("fits gifting, food and shopping days to businesses that sell to the public", () => {
    const bakery = { businessType: "Bakery" };
    const agency = { businessType: "Marketing Agency" };
    expect(scoring.businessFit(calendar("valentines_day"), bakery)).toBe(0.9);
    expect(scoring.businessFit(calendar("valentines_day"), agency)).toBe(0.4);
    expect(scoring.businessFit(calendar("valentines_day"), { businessType: "" })).toBe(0.7);
    expect(scoring.businessFit(calendar("new_years_day"), agency)).toBe(0.7); // not a themed day
    expect(scoring.businessFit({ triggerType: "performance_spike", targetChannel: "linkedin" }, agency)).toBe(0.9);
    expect(scoring.businessFit({ triggerType: "posting_gap", targetChannel: "facebook" }, bakery)).toBe(0.8);
    expect(scoring.businessFit({ ...calendar("christmas_day"), targetChannel: null }, bakery)).toBe(0); // nowhere to post
  });

  it("goes by the business type first, and the offer only when the type doesn't say", () => {
    expect(scoring.audienceOf({ businessType: "SaaS", offer: "POS software for restaurants and coffee shops" })).toBe("business");
    expect(scoring.audienceOf({ businessType: "Bakery", offer: "Wholesale bread" })).toBe("consumer");
    expect(scoring.audienceOf({ businessType: "Family business", offer: "Handmade candles" })).toBe("consumer");
    expect(scoring.audienceOf({ businessType: "", offer: "Bookkeeping" })).toBe("business");
    expect(scoring.audienceOf(null)).toBe("unknown");
  });

  it("reads #19's normalised prediction, or counts a draft as average without one", () => {
    expect(scoring.engagementOf({ normalizedScore: 75 })).toBe(0.75);
    expect(scoring.engagementOf({ normalizedScore: 140 })).toBe(1);
    expect(scoring.engagementOf(null)).toBe(scoring.NEUTRAL_ENGAGEMENT);
  });

  it("is strictest at high sensitivity", () => {
    expect(scoring.thresholdFor("low")).toBe(0.2);
    expect(scoring.thresholdFor("medium")).toBe(0.3);
    expect(scoring.thresholdFor("high")).toBe(0.4);
    expect(scoring.thresholdFor(undefined)).toBe(0.3);
  });

  it("sends a typical draft for a moment that suits the business at medium, until the owner has twice said it isn't relevant", () => {
    const medium = scoring.thresholdFor("medium");
    const score = (weight, fit = 0.9) => scoring.relevance({ weight, fit, engagement: scoring.NEUTRAL_ENGAGEMENT }).score;
    expect(score(1)).toBeGreaterThanOrEqual(medium);
    expect(score(1, 0.7)).toBeGreaterThanOrEqual(medium); // a day that suits it less, or a business type that doesn't say
    expect(score(0.8)).toBeGreaterThanOrEqual(medium);
    expect(score(0.64)).toBeLessThan(medium);
    expect(score(1, 0.4)).toBeLessThan(medium); // Valentine's Day for a business-to-business company
  });
});

describe("feedback rule", () => {
  it("multiplies the weight by 0.8 for each 'Not relevant', down to 0.2 (rounded to 4 places each time)", () => {
    const seen = [];
    let w = 1;
    for (let i = 0; i < 9; i += 1) seen.push((w = scoring.nextWeight(w, "not_relevant")));
    expect(seen).toEqual([0.8, 0.64, 0.512, 0.4096, 0.3277, 0.2622, 0.2098, 0.2, 0.2]);
  });

  it("adds 0.05 for each approval, up to 1", () => {
    expect(scoring.nextWeight(0.64, "approved")).toBe(0.69);
    expect(scoring.nextWeight(0.98, "approved")).toBe(1);
    expect(scoring.nextWeight(1, "approved")).toBe(1);
  });

  it("leaves the weight alone for any other response", () => {
    for (const r of ["skipped", "snoozed", "edited", "ignored", null]) expect(scoring.nextWeight(0.8, r)).toBe(0.8);
  });

  it("reads a workspace's weight, starting at 1 and kept within the floor and ceiling", () => {
    expect(scoring.weightFor(null, "posting_gap")).toBe(1);
    expect(scoring.weightFor({ triggerWeights: { posting_gap: 0.5 } }, "posting_gap")).toBe(0.5);
    expect(scoring.weightFor({ triggerWeights: { posting_gap: 0.01 } }, "posting_gap")).toBe(0.2);
  });
});

describe("draft topic", () => {
  it("names the occasion and its date, without the trigger's countdown or made-up deals", () => {
    const topic = topicFor(
      { triggerType: "calendar_moment", sourceReference: { snippet: "Christmas Day, 2026-12-25 (in 5 days)" } },
      { offer: "Sourdough and pastries" }
    );
    expect(topic).toMatch(/Christmas Day \(25 December 2026\)/);
    expect(topic).not.toMatch(/in 5 days/);
    expect(topic).toMatch(/Don't say how many days away/);
    expect(topic).toMatch(/without inventing deals/);
    expect(topic).toMatch(/Sourdough and pastries/);
  });

  it("builds a spike's follow-up on the post itself, never on its scores", () => {
    const opportunity = {
      triggerType: "performance_spike",
      sourceReference: { snippet: "Scored 40 against a typical 10 (4.0×): Rye loaf Our new rye loaf is here" },
    };
    const topic = topicFor(opportunity, {}, { sourcePost: { content: { title: "Untitled Post", body: "Our new rye loaf is here" } } });
    expect(topic).toMatch(/"Our new rye loaf is here"/);
    expect(topic).not.toMatch(/Scored|typical|4\.0/);
    expect(topic).not.toMatch(/Untitled Post/);
  });
});
