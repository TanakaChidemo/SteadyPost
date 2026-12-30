const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const { setupTestDB, teardownTestDB, createToken } = require("./testHelpers");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const userModel = require("../src/models/user.model");
const businessProfileModel = require("../src/models/businessProfile.model");
const notificationSettingsModel = require("../src/models/notificationSettings.model");
const opportunityModel = require("../src/models/opportunity.model");
const { Post } = require("../src/models/post.model");
const BaseLlmAdapter = require("../src/services/llm/BaseLlmAdapter");
const { llmAdapterRegistry } = require("../src/services/llm/llmAdapterRegistry");
const BasePredictionAdapter = require("../src/services/prediction/BasePredictionAdapter");
const {
  DEFAULT_ADAPTER_KEY,
  registerPredictionAdapter,
  resetPredictionAdapters,
} = require("../src/services/prediction/predictionAdapterRegistry");
const pipeline = require("../src/services/opportunities/pipeline");
const feedback = require("../src/services/opportunities/feedback");
const { claimDue, unclaim } = require("../src/services/opportunities/budget");

jest.setTimeout(30000);

class StubLlm extends BaseLlmAdapter {
  constructor() {
    super("stub-llm");
    this.calls = [];
    this.reply = () => ({ caption: "Fresh bread for the occasion, baked this morning. Come and say hello.", provider: "groq", model: "stub-model" });
  }

  async generateCaption(params) {
    this.calls.push(params);
    return this.reply(params);
  }
}

class StubPredictor extends BasePredictionAdapter {
  constructor() {
    super("stub-predictor");
    this.normalizedScore = 70;
  }

  async predictEngagement() {
    return {
      predictedScore: 50,
      normalizedScore: this.normalizedScore,
      modelVersion: "stub-v1",
      confidence: "low",
      recommendedTimeSlots: [{ nextOccurrenceIso: "2027-01-06T09:00:00.000Z" }],
    };
  }
}

/**
 * F11 (#24.3) acceptance bar: the daily cap is never exceeded, quiet hours
 * hold across time zones (including overnight), a flagged draft is never
 * sent, and the feedback rule moves weights exactly as documented.
 */
describe("opportunity drafting, screening, scoring and budget", () => {
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;
  const now = new Date("2027-01-04T12:00:00Z"); // a Monday, midday UTC
  const userIds = [];
  const workspaceIds = [];
  let owner;
  let llm;
  let predictor;
  let seq = 0;

  async function business(name, { profile = {}, settings = null } = {}) {
    const ws = await workspaceModel.create({ name, ownerId: owner.id });
    workspaceIds.push(ws.id);
    await membershipModel.create({ workspaceId: ws.id, userId: owner.id, role: "owner", status: "active" });
    const savedProfile = await businessProfileModel.create({
      workspaceId: ws.id,
      businessType: "Bakery",
      offer: "Sourdough",
      audience: "Locals",
      tone: ["friendly"],
      onboardingCompletedAt: now,
      ...profile,
    });
    const savedSettings = settings ? await notificationSettingsModel.create({ workspaceId: ws.id, ...settings }) : null;
    return { ws: await workspaceModel.findById(ws.id), profile: savedProfile, settings: savedSettings };
  }

  const opportunity = (ws, extra = {}) =>
    opportunityModel.create({
      workspaceId: ws.id,
      triggerType: "calendar_moment",
      dedupeKey: `test:${(seq += 1)}`,
      sourceReference: { entityType: "holiday", entityId: "GB:valentines_day", snippet: "Valentine's Day, 2027-02-14 (in 5 days)" },
      status: "pending",
      expiresAt: new Date(now.getTime() + 5 * DAY),
      targetChannel: "instagram",
      recipientUserId: owner.id,
      ...extra,
    });

  const reload = (o) => opportunityModel.Opportunity.findById(o.id).lean();
  const settingsOf = (ws) => notificationSettingsModel.findByWorkspaceId(ws.id);
  const run = async (b, at = now) => pipeline.processWorkspace(b.ws, { profile: b.profile, settings: await settingsOf(b.ws) }, at);

  beforeAll(async () => {
    await setupTestDB();
    await opportunityModel.Opportunity.init();
    owner = await userModel.create({ email: `pipe_owner_${Date.now()}@example.com`, name: "Owner" });
    userIds.push(owner.id);
  });

  beforeEach(() => {
    llm = new StubLlm();
    predictor = new StubPredictor();
    llmAdapterRegistry.register("ai-service", llm);
    registerPredictionAdapter(DEFAULT_ADAPTER_KEY, predictor);
  });

  afterEach(() => {
    llmAdapterRegistry.resetDefaults();
    resetPredictionAdapters();
  });

  afterAll(async () => {
    if (mongoose.connection.readyState !== 1) return;
    await opportunityModel.Opportunity.deleteMany({ workspaceId: { $in: workspaceIds } });
    await Post.deleteMany({ workspaceId: { $in: workspaceIds } });
    await mongoose.connection.collection("smartlinks").deleteMany({ workspaceId: { $in: workspaceIds } });
    await notificationSettingsModel.NotificationSettings.deleteMany({ workspaceId: { $in: workspaceIds } });
    await businessProfileModel.BusinessProfile.deleteMany({ workspaceId: { $in: workspaceIds } });
    await membershipModel.Membership.deleteMany({ workspaceId: { $in: workspaceIds } });
    await workspaceModel.Workspace.deleteMany({ _id: { $in: workspaceIds } });
    await mongoose.connection.collection("users").deleteMany({ _id: { $in: userIds } });
    await teardownTestDB();
  });

  describe("drafting and scoring", () => {
    it("drafts, screens and scores a good opportunity, then readies it with a draft post", async () => {
      const b = await business("Ready Bakery");
      const o = await opportunity(b.ws);
      expect(await run(b)).toEqual({ drafted: 1, ready: 1, suppressed: 0 });

      expect(llm.calls[0]).toMatchObject({ platform: "instagram", tone: "friendly", workspaceId: b.ws.id });
      expect(llm.calls[0].topic).toMatch(/Valentine's Day/);
      const after = await reload(o);
      expect(after).toMatchObject({
        status: "ready",
        relevanceScore: 0.63, // weight 1 × fit 0.9 (a bakery on Valentine's Day) × engagement 0.7
        scoreBreakdown: { weight: 1, fit: 0.9, engagement: 0.7, threshold: 0.3 },
        draft: { provider: "groq", guardrails: { passed: true } },
        sensitivityFlag: false,
      });
      expect(after.sendAfter.toISOString()).toBe(now.toISOString());
      expect(after.scoreBreakdown.recommendedSlot.toISOString()).toBe("2027-01-06T09:00:00.000Z");

      const post = await Post.findById(after.linkedDraftId).lean();
      expect(post).toMatchObject({
        workspaceId: b.ws.id,
        authorId: owner.id,
        channel: "instagram",
        status: "draft",
        origin: "opportunity",
        content: { body: after.draft.body, title: "Suggested: Valentine's Day" },
        aiMetadata: { opportunityId: o.id, triggerType: "calendar_moment" },
      });
    });

    it("never readies or sends a draft the guardrails flag, and keeps it for the record", async () => {
      const b = await business("Flagged Bakery", { profile: { guardrails: { bannedKeywords: ["meteor"] } } });
      llm.reply = () => ({ caption: "A meteor is going to strike the earth today. Buy bread.", provider: "groq", model: "m" });
      const o = await opportunity(b.ws);
      expect(await run(b)).toEqual({ drafted: 0, ready: 0, suppressed: 1 });

      const after = await reload(o);
      expect(after).toMatchObject({ status: "suppressed", suppressedReason: "guardrails", sensitivityFlag: true, linkedDraftId: null });
      expect(after.draft.body).toMatch(/meteor/);
      expect(after.draft.guardrails.passed).toBe(false);
      expect(after.draft.guardrails.categories).toContain("banned_claims");
      expect(await Post.countDocuments({ workspaceId: b.ws.id })).toBe(0);
      expect(await claimDue(b.ws.id, now)).toEqual([]);
      expect(await run(b)).toEqual({ drafted: 0, ready: 0, suppressed: 0 }); // and stays that way
    });

    it("drafts opportunities stored before #24.3, which have no drafting fields yet", async () => {
      const b = await business("Older Bakery");
      const o = await opportunity(b.ws);
      await opportunityModel.Opportunity.collection.updateOne(
        { _id: o.id },
        { $unset: { draftAttempts: "", draft: "", scoreBreakdown: "", sendAfter: "", sendLog: "", suppressedReason: "" } }
      );
      expect(await run(b)).toEqual({ drafted: 1, ready: 1, suppressed: 0 });
    });

    it("doesn't use the template fallback as a draft: it tries again, three times in all", async () => {
      const b = await business("Offline Bakery");
      llm.reply = () => ({ caption: "✨ Swipe to see how we build systems that scale!", provider: "template", model: "local-template-fallback" });
      const o = await opportunity(b.ws);
      expect(await run(b)).toEqual({ drafted: 0, ready: 0, suppressed: 0 });
      expect(await reload(o)).toMatchObject({ status: "pending", draftAttempts: 1, draft: null });

      llm.reply = () => null; // the AI service is down
      await run(b);
      expect(await reload(o)).toMatchObject({ status: "pending", draftAttempts: 2 });
      expect(await run(b)).toEqual({ drafted: 0, ready: 0, suppressed: 1 });
      expect(await reload(o)).toMatchObject({ status: "suppressed", suppressedReason: "no_draft", draftAttempts: 3 });
    });

    it("doesn't use a caption too long for its channel: X would cut it off", async () => {
      const b = await business("Wordy Bakery");
      llm.reply = () => ({ caption: "Fresh bread. ".repeat(30), provider: "groq", model: "m" }); // 390 characters
      const o = await opportunity(b.ws, { targetChannel: "twitter" });
      expect(await run(b)).toEqual({ drafted: 0, ready: 0, suppressed: 0 });
      expect(await reload(o)).toMatchObject({ status: "pending", draft: null, draftAttempts: 1 });

      llm.reply = () => ({ caption: "Fresh rye, out of the oven at 8.", provider: "groq", model: "m" });
      expect((await run(b)).ready).toBe(1);
    });

    it("holds an older google_business opportunity to the Google Business limit", async () => {
      const b = await business("Listed Bakery");
      llm.reply = () => ({ caption: "Fresh bread. ".repeat(130), provider: "groq", model: "m" }); // 1,690 characters, over 1,500
      const o = await opportunity(b.ws, { targetChannel: "google_business" });
      expect(await run(b)).toEqual({ drafted: 0, ready: 0, suppressed: 0 });
      expect(llm.calls[0].platform).toBe("gbp");
      expect(await reload(o)).toMatchObject({ status: "pending", draft: null });
    });

    it("suppresses a draft predicted to do too poorly", async () => {
      const b = await business("Quiet Bakery");
      predictor.normalizedScore = 20; // 1 × 0.9 × 0.2 = 0.18
      const o = await opportunity(b.ws);
      expect(await run(b)).toEqual({ drafted: 0, ready: 0, suppressed: 1 });
      expect(await reload(o)).toMatchObject({ status: "suppressed", suppressedReason: "low_score", relevanceScore: 0.18 });
    });

    it("doesn't draft what couldn't reach the threshold anyway", async () => {
      const b = await business("Tired Bakery", { settings: { triggerWeights: { calendar_moment: 0.3 } } });
      const o = await opportunity(b.ws, { sourceReference: { entityType: "holiday", entityId: "GB:new_years_day", snippet: "New Year's Day" } });
      // At best 0.3 × 0.7 = 0.21, under 0.3.
      expect(await run(b)).toEqual({ drafted: 0, ready: 0, suppressed: 1 });
      expect(llm.calls).toHaveLength(0);
      expect(await reload(o)).toMatchObject({ status: "suppressed", suppressedReason: "low_score", relevanceScore: 0.21 });
    });

    it("lets fewer through at high sensitivity", async () => {
      // A business type that doesn't say (fit 0.7) and a draft at 0.5: 0.35, over medium's 0.3, under high's 0.4.
      predictor.normalizedScore = 50;
      const medium = await business("Medium Shop", { profile: { businessType: "Studio" } });
      const high = await business("High Shop", { profile: { businessType: "Studio" }, settings: { sensitivityLevel: "high" } });
      await opportunity(medium.ws);
      await opportunity(high.ws);
      expect((await run(medium)).ready).toBe(1);
      expect(await run(high)).toEqual({ drafted: 0, ready: 0, suppressed: 1 });
    });

    it("drafts at most three a run and readies at most two, best first; the rest wait their turn", async () => {
      const b = await business("Busy Bakery");
      const valentines = await opportunity(b.ws); // fit 0.9
      const plain = [];
      for (let i = 0; i < 4; i += 1) {
        plain.push(await opportunity(b.ws, { sourceReference: { entityType: "holiday", entityId: "GB:new_years_day", snippet: "New Year's Day" } }));
      }
      expect(await run(b)).toEqual({ drafted: 3, ready: 2, suppressed: 0 });
      expect(llm.calls).toHaveLength(3);
      expect((await reload(valentines)).status).toBe("ready");
      const waiting = await opportunityModel.Opportunity.find({ workspaceId: b.ws.id, status: "pending", draft: { $ne: null } }).lean();
      expect(waiting).toHaveLength(1); // drafted, waiting for room

      // Next run: the last two get drafted; two more are readied (cap 5 − 2 ready = room for 3, but two a run).
      expect(await run(b)).toEqual({ drafted: 2, ready: 2, suppressed: 0 });
      expect(llm.calls).toHaveLength(5);
      // Then only one fits under the cap of 5.
      expect(await run(b)).toEqual({ drafted: 0, ready: 1, suppressed: 0 });
      expect(await opportunityModel.Opportunity.countDocuments({ workspaceId: b.ws.id, status: "ready" })).toBe(5);
    });

    it("readies nothing more once the day's nudges are used up", async () => {
      const today = "2027-01-04";
      const b = await business("Spent Bakery", { settings: { dailyCap: 2, sendDay: today, sendsToday: 2 } });
      const o = await opportunity(b.ws);
      expect(await run(b)).toEqual({ drafted: 1, ready: 0, suppressed: 0 });
      expect((await reload(o)).status).toBe("pending"); // drafted, and still due tomorrow
      // The weight and sensitivity move before it's readied: the breakdown follows the score.
      await notificationSettingsModel.upsert(b.ws.id, { "triggerWeights.calendar_moment": 0.8, sensitivityLevel: "high" });
      expect(await run(b, new Date(now.getTime() + DAY))).toMatchObject({ ready: 1 });
      const after = await reload(o);
      expect(after).toMatchObject({
        relevanceScore: 0.504, // 0.8 × 0.9 × 0.7
        scoreBreakdown: { weight: 0.8, fit: 0.9, engagement: 0.7, threshold: 0.4 },
      });
      expect(after.scoreBreakdown.recommendedSlot).toBeInstanceOf(Date);
    });
  });

  describe("quiet hours", () => {
    const overnight = (timeZone) => ({ enabled: true, start: "22:00", end: "08:00", timeZone });

    it("holds a nudge readied during quiet hours until they end, on the business's clock", async () => {
      const b = await business("Night Bakery", { settings: { quietHours: overnight("Pacific/Auckland") } });
      const o = await opportunity(b.ws);
      const lateInAuckland = new Date("2027-01-04T10:30:00Z"); // 23:30 in Auckland (UTC+13 in January)
      await run(b, lateInAuckland);
      const after = await reload(o);
      expect(after.status).toBe("ready");
      expect(after.sendAfter.toISOString()).toBe("2027-01-04T19:00:00.000Z"); // 08:00 on the 5th, Auckland time

      expect(await claimDue(b.ws.id, lateInAuckland)).toEqual([]);
      expect(await claimDue(b.ws.id, new Date("2027-01-04T18:59:00Z"))).toEqual([]);
      const sent = await claimDue(b.ws.id, new Date("2027-01-04T19:00:00Z"));
      expect(sent.map((s) => s.id)).toEqual([o.id]);
    });

    it("doesn't make a draft for a moment that's over before the quiet hours end", async () => {
      const b = await business("Late Bakery", { settings: { quietHours: overnight("UTC") } });
      const o = await opportunity(b.ws, { expiresAt: new Date("2027-01-04T23:59:59.999Z") });
      await run(b, new Date("2027-01-04T22:30:00Z"));
      expect((await reload(o)).status).toBe("pending");
      expect(await Post.countDocuments({ workspaceId: b.ws.id })).toBe(0);
    });

    it("sends nothing during quiet hours, even if it was ready before they began", async () => {
      const b = await business("Evening Bakery", { settings: { quietHours: overnight("Europe/London") } });
      await opportunity(b.ws);
      await run(b, new Date("2027-01-04T21:00:00Z"));
      expect(await claimDue(b.ws.id, new Date("2027-01-04T22:15:00Z"))).toEqual([]);
      expect(await claimDue(b.ws.id, new Date("2027-01-05T07:59:00Z"))).toEqual([]);
      expect(await claimDue(b.ws.id, new Date("2027-01-05T08:00:00Z"))).toHaveLength(1);
    });
  });

  describe("the daily cap", () => {
    async function readyOnes(b, count, { sendAfter = now } = {}) {
      const made = [];
      for (let i = 0; i < count; i += 1) {
        made.push(await opportunity(b.ws, { status: "ready", sendAfter, relevanceScore: 0.5 + i / 100 }));
      }
      return made;
    }

    it("is never exceeded, even with two claims at once", async () => {
      const b = await business("Capped Bakery", { settings: { dailyCap: 3 } });
      await readyOnes(b, 5);
      const [first, second] = await Promise.all([claimDue(b.ws.id, now), claimDue(b.ws.id, now)]);
      const ids = [...first, ...second].map((o) => o.id);
      expect(ids).toHaveLength(3);
      expect(new Set(ids).size).toBe(3); // and none twice
      expect(await claimDue(b.ws.id, now)).toEqual([]);
      expect((await settingsOf(b.ws)).sendsToday).toBe(3);
      expect(await opportunityModel.Opportunity.countDocuments({ workspaceId: b.ws.id, status: "sent" })).toBe(3);

      // The next day has room again.
      expect(await claimDue(b.ws.id, new Date(now.getTime() + DAY))).toHaveLength(2);
    });

    it("hands out the best first", async () => {
      const b = await business("Choosy Bakery", { settings: { dailyCap: 1 } });
      const made = await readyOnes(b, 3);
      const [sent] = await claimDue(b.ws.id, now);
      expect(sent.id).toBe(made[2].id); // the highest relevanceScore
    });

    it("counts a snoozed nudge coming back like any other", async () => {
      const b = await business("Snoozy Bakery", { settings: { dailyCap: 2 } });
      const snoozed = await opportunity(b.ws, {
        status: "sent", sentTime: new Date(now.getTime() - 5 * HOUR), sendLog: [new Date(now.getTime() - 5 * HOUR)],
        snoozedUntil: new Date(now.getTime() - HOUR), ownerResponse: "snoozed", relevanceScore: 0.9,
      });
      await readyOnes(b, 2);
      const sent = await claimDue(b.ws.id, now);
      expect(sent).toHaveLength(2);
      expect(sent[0].id).toBe(snoozed.id);
      const back = await reload(snoozed);
      expect(back.snoozedUntil).toBeNull();
      expect(back.sendLog).toHaveLength(2);
      expect((await settingsOf(b.ws)).sendsToday).toBe(2);
    });

    it("counts by the business's own date", async () => {
      const b = await business("Kiwi Bakery", { settings: { dailyCap: 1, quietHours: { enabled: false, timeZone: "Pacific/Auckland" } } });
      await readyOnes(b, 2, { sendAfter: new Date("2027-01-04T00:00:00Z") });
      // 10:00 UTC on the 4th is 23:00 on the 4th in Auckland; 11:00 UTC is already the 5th there.
      expect(await claimDue(b.ws.id, new Date("2027-01-04T10:00:00Z"))).toHaveLength(1);
      expect((await settingsOf(b.ws)).sendDay).toBe("2027-01-04");
      expect(await claimDue(b.ws.id, new Date("2027-01-04T10:30:00Z"))).toHaveLength(0);
      expect(await claimDue(b.ws.id, new Date("2027-01-04T11:00:00Z"))).toHaveLength(1);
      expect((await settingsOf(b.ws)).sendDay).toBe("2027-01-05");
    });

    it("gives a nudge back if it couldn't be sent", async () => {
      const b = await business("Retry Bakery", { settings: { dailyCap: 1 } });
      const [o] = await readyOnes(b, 1);
      const [claimed] = await claimDue(b.ws.id, now);
      expect(await unclaim(claimed)).toBe(true);
      expect(await reload(o)).toMatchObject({ status: "ready", sentTime: null, sendLog: [] });
      expect((await settingsOf(b.ws)).sendsToday).toBe(0);
      expect(await claimDue(b.ws.id, now)).toHaveLength(1);
    });

    it("frees the place on the day it was counted, even if the time zone changed since", async () => {
      const b = await business("Moving Bakery", { settings: { dailyCap: 1 } });
      await readyOnes(b, 1);
      const [claimed] = await claimDue(b.ws.id, now); // the 4th in UTC, already the 5th in Auckland
      await notificationSettingsModel.upsert(b.ws.id, { quietHours: { timeZone: "Pacific/Auckland" } });
      expect(await unclaim(claimed)).toBe(true);
      expect(await settingsOf(b.ws)).toMatchObject({ sendDay: "2027-01-04", sendsToday: 0 });
    });

    it("uses the settings another call made first", async () => {
      const b = await business("Racing Bakery", { settings: { dailyCap: 7 } });
      const { NotificationSettings } = notificationSettingsModel;
      const spy = jest.spyOn(NotificationSettings, "findOneAndUpdate").mockImplementationOnce(() => ({
        lean: () => Promise.reject(Object.assign(new Error("E11000 duplicate key"), { code: 11000 })),
      }));
      try {
        expect(await notificationSettingsModel.ensure(b.ws.id)).toMatchObject({ workspaceId: b.ws.id, dailyCap: 7 });
      } finally {
        spy.mockRestore();
      }
    });

    it("doesn't hand out one that has expired", async () => {
      const b = await business("Stale Bakery");
      await opportunity(b.ws, { status: "ready", sendAfter: now, expiresAt: new Date(now.getTime() - HOUR) });
      expect(await claimDue(b.ws.id, now)).toEqual([]);
    });
  });

  describe("feedback", () => {
    async function respond(b, o, response) {
      return request(app)
        .post(`/api/v1/opportunities/${o.id}/respond`)
        .set({ Authorization: `Bearer ${createToken(owner)}`, "X-Workspace-Id": b.ws.id })
        .send({ response });
    }
    const weights = async (b) => (await settingsOf(b.ws))?.triggerWeights;

    it("moves the trigger type's weight exactly as documented, once per change of answer", async () => {
      const b = await business("Learning Bakery");
      const one = await opportunity(b.ws, { status: "sent" });
      const two = await opportunity(b.ws, { status: "sent" });

      expect((await respond(b, one, "not_relevant")).status).toBe(200);
      expect((await weights(b)).calendar_moment).toBe(0.8);
      await respond(b, one, "not_relevant"); // the same answer again: no change
      expect((await weights(b)).calendar_moment).toBe(0.8);
      await respond(b, two, "not_relevant");
      expect((await weights(b)).calendar_moment).toBe(0.64);
      await feedback.recordResponse(b.ws.id, two.id, { response: "approved" }); // its post was approved after all
      expect((await weights(b)).calendar_moment).toBe(0.69);
      await respond(b, one, "skipped");
      expect(await weights(b)).toMatchObject({ calendar_moment: 0.69, performance_spike: 1, posting_gap: 1 });
    });

    it("stops at the floor and the ceiling, even with answers at the same time", async () => {
      const b = await business("Floor Bakery", { settings: { triggerWeights: { posting_gap: 0.25 } } });
      const gaps = [];
      for (let i = 0; i < 3; i += 1) gaps.push(await opportunity(b.ws, { triggerType: "posting_gap", status: "sent" }));
      await Promise.all(gaps.map((o) => respond(b, o, "not_relevant")));
      expect((await weights(b)).posting_gap).toBe(0.2);

      const c = await business("Ceiling Bakery", { settings: { triggerWeights: { performance_spike: 0.97 } } });
      const spikes = [];
      for (let i = 0; i < 2; i += 1) spikes.push(await opportunity(c.ws, { triggerType: "performance_spike", status: "sent" }));
      await Promise.all(spikes.map((o) => feedback.recordResponse(c.ws.id, o.id, { response: "approved" })));
      expect((await weights(c)).performance_spike).toBe(1);
    });

    it("lowers what gets through next time", async () => {
      const b = await business("Picky Bakery");
      const first = await opportunity(b.ws, { status: "sent" });
      await respond(b, first, "not_relevant");
      await respond(b, await opportunity(b.ws, { status: "sent" }), "not_relevant"); // weight now 0.64
      predictor.normalizedScore = 50;
      const next = await opportunity(b.ws); // 0.64 × 0.9 × 0.5 = 0.288, under 0.3
      await run(b);
      expect(await reload(next)).toMatchObject({ status: "suppressed", suppressedReason: "low_score" });
    });

    it("refuses a response it doesn't know, and saves nothing", async () => {
      const b = await business("Muddled Bakery");
      const o = await opportunity(b.ws, { status: "sent" });
      for (const bad of ["maybe", { $ne: null }, ["approved"], 5]) expect((await respond(b, o, bad)).status).toBe(400);
      expect((await reload(o)).ownerResponse).toBeNull();
    });

    it("says not found if the opportunity goes while it's being answered", async () => {
      const b = await business("Vanishing Bakery");
      const o = await opportunity(b.ws, { status: "sent" });
      const spy = jest.spyOn(feedback, "recordResponse").mockResolvedValueOnce(null);
      try {
        expect((await respond(b, o, "skipped")).status).toBe(404);
      } finally {
        spy.mockRestore();
      }
    });

    it("neither drafts one already answered in the app, nor lets it hold a place under the cap", async () => {
      const b = await business("Answered Bakery", { settings: { dailyCap: 1 } });
      const pending = await opportunity(b.ws);
      const readied = await opportunity(b.ws, { status: "ready", sendAfter: now });
      for (const o of [pending, readied]) await respond(b, o, "skipped");
      const fresh = await opportunity(b.ws);
      expect(await run(b)).toMatchObject({ ready: 1 });
      expect((await reload(pending)).draft).toBeNull();
      expect((await reload(fresh)).status).toBe("ready");
    });

    it("won't take \"approved\" as an answer: only approving the post counts", async () => {
      const b = await business("Shortcut Bakery", { settings: { triggerWeights: { calendar_moment: 0.5 } } });
      const o = await opportunity(b.ws, { status: "sent" });
      expect((await respond(b, o, "approved")).status).toBe(400);
      expect((await reload(o)).ownerResponse).toBeNull();
      expect((await weights(b)).calendar_moment).toBe(0.5);
    });

    it("doesn't find another business's opportunity", async () => {
      const b = await business("Mine Bakery");
      const other = await business("Theirs Bakery");
      const o = await opportunity(other.ws, { status: "sent" });
      expect((await respond(b, o, "skipped")).status).toBe(404);
      expect((await reload(o)).ownerResponse).toBeNull();
    });

    it("counts turning one into a draft as an edit, and as an approval only once the post is approved", async () => {
      const b = await business("Converting Bakery", { settings: { triggerWeights: { calendar_moment: 0.5 } } });
      const o = await opportunity(b.ws, { status: "sent" });
      const res = await request(app)
        .post(`/api/v1/opportunities/${o.id}/convert-draft`)
        .set({ Authorization: `Bearer ${createToken(owner)}`, "X-Workspace-Id": b.ws.id })
        .send({ body: "Bread for two" });
      expect(res.status).toBe(201);
      expect(await reload(o)).toMatchObject({ ownerResponse: "edited", linkedDraftId: res.body.post.id });
      expect((await weights(b)).calendar_moment).toBe(0.5);

      const act = (step) =>
        request(app)
          .post(`/api/v1/posts/${res.body.post.id}/${step}`)
          .set({ Authorization: `Bearer ${createToken(owner)}`, "X-Workspace-Id": b.ws.id });
      expect((await act("submit-approval")).status).toBe(200);
      expect((await weights(b)).calendar_moment).toBe(0.5);
      expect((await act("approve")).status).toBe(200);
      const after = await reload(o);
      expect(after.ownerResponse).toBe("approved");
      expect(after.editedAt).toBeInstanceOf(Date); // still known to have been edited first
      expect((await weights(b)).calendar_moment).toBe(0.55);
    });

    it("can't be set through the settings endpoint", async () => {
      const b = await business("Sneaky Bakery");
      await request(app)
        .put("/api/v1/business-profile/notifications")
        .set({ Authorization: `Bearer ${createToken(owner)}`, "X-Workspace-Id": b.ws.id })
        .send({ dailyCap: 4, triggerWeights: { calendar_moment: 0.01 }, sendsToday: 99 });
      const saved = await settingsOf(b.ws);
      expect(saved.dailyCap).toBe(4);
      expect(saved.triggerWeights.calendar_moment).toBe(1);
      expect(saved.sendsToday).toBe(0);
    });
  });

  describe("settings the budget relies on", () => {
    const put = (b, body) =>
      request(app)
        .put("/api/v1/business-profile/notifications")
        .set({ Authorization: `Bearer ${createToken(owner)}`, "X-Workspace-Id": b.ws.id })
        .send(body);

    it("refuses a daily cap or quiet-hour time that isn't valid", async () => {
      const b = await business("Valid Bakery");
      expect((await put(b, { dailyCap: 3, quietHours: { start: "21:30", end: "07:00" } })).status).toBe(200);
      for (const bad of [{ dailyCap: 0 }, { dailyCap: 2.5 }, { dailyCap: "5" }, { quietHours: { start: "9pm" } }, { quietHours: { end: "24:00" } }]) {
        expect((await put(b, bad)).status).toBe(400);
      }
    });
  });

  describe("unused drafts", () => {
    it("removes a suggested draft nobody touched once its opportunity expires, and keeps an edited one", async () => {
      const b = await business("Tidy Bakery");
      const untouched = await opportunity(b.ws, { expiresAt: new Date(now.getTime() + HOUR) });
      const edited = await opportunity(b.ws, { expiresAt: new Date(now.getTime() + HOUR) });
      await run(b);
      const [u, e] = [await reload(untouched), await reload(edited)];
      await Post.updateOne({ _id: e.linkedDraftId }, { $set: { "content.body": "My own words" } });

      await opportunityModel.expirePending(new Date(now.getTime() + 2 * HOUR));
      await pipeline.removeUnusedDrafts(b.ws.id);
      expect(await Post.findById(u.linkedDraftId).lean()).toBeNull();
      expect(await mongoose.connection.collection("smartlinks").countDocuments({ postId: u.linkedDraftId })).toBe(0);
      expect(await Post.findById(e.linkedDraftId).lean()).toMatchObject({ content: { body: "My own words" } });
      expect((await reload(untouched)).status).toBe("expired");
    });

    it("keeps a draft someone worked on without changing its text", async () => {
      const b = await business("Photo Bakery");
      const edits = [{ mediaUrls: ["https://example.com/loaf.jpg"] }, { scheduledAt: "2027-01-06T09:00:00.000Z" }];
      const made = [];
      for (let i = 0; i < edits.length; i += 1) made.push(await opportunity(b.ws, { expiresAt: new Date(now.getTime() + HOUR) }));
      await run(b);
      const postIds = [];
      for (const [i, o] of made.entries()) {
        const { linkedDraftId } = await reload(o);
        postIds.push(linkedDraftId);
        const res = await request(app)
          .put(`/api/v1/posts/${linkedDraftId}`)
          .set({ Authorization: `Bearer ${createToken(owner)}`, "X-Workspace-Id": b.ws.id })
          .send(edits[i]);
        expect(res.status).toBe(200);
      }
      await opportunityModel.expirePending(new Date(now.getTime() + 2 * HOUR));
      await pipeline.removeUnusedDrafts(b.ws.id);
      expect(await Post.countDocuments({ _id: { $in: postIds } })).toBe(2);
    });
  });
});
