const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const { setupTestDB, teardownTestDB, createToken } = require("./testHelpers");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const userModel = require("../src/models/user.model");
const businessProfileModel = require("../src/models/businessProfile.model");
const notificationSettingsModel = require("../src/models/notificationSettings.model");
const socialAccountModel = require("../src/models/socialAccount.model");
const opportunityModel = require("../src/models/opportunity.model");
const { Post } = require("../src/models/post.model");
const { PostMetrics } = require("../src/models/postMetrics.model");
const { runForWorkspace, runOpportunityTriggers } = require("../src/services/opportunities/opportunityJob");
const BaseLlmAdapter = require("../src/services/llm/BaseLlmAdapter");
const { llmAdapterRegistry } = require("../src/services/llm/llmAdapterRegistry");

/** Writes the caption it's given, or nothing (as when the AI service is down). */
class StubLlm extends BaseLlmAdapter {
  constructor(caption = null) {
    super("stub-llm");
    this.caption = caption;
  }

  async generateCaption() {
    return this.caption ? { caption: this.caption, provider: "groq", model: "stub" } : null;
  }
}

jest.setTimeout(30000);

/**
 * F11 (#24.2) acceptance bar: running the job twice makes no duplicates, the
 * internal endpoint refuses calls without the secret, and what's stored is
 * a pending opportunity for the right person and channel.
 */
describe("opportunity job", () => {
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;
  // Five days before Christmas, so the UK list has Christmas Eve and Christmas Day ahead.
  const now = new Date("2026-12-20T12:00:00Z");
  const userIds = [];
  const workspaceIds = [];
  let owner, editor;

  async function person(name) {
    const user = await userModel.create({ email: `opp_${name}_${Date.now()}@example.com`, name });
    userIds.push(user.id);
    return user;
  }

  async function business(
    name,
    { onboarded = true, country = "United Kingdom", channels = ["instagram"], connected = ["instagram"] } = {}
  ) {
    const ws = await workspaceModel.create({ name, ownerId: owner.id });
    workspaceIds.push(ws.id);
    await membershipModel.create({ workspaceId: ws.id, userId: owner.id, role: "owner", status: "active" });
    await businessProfileModel.create({
      workspaceId: ws.id,
      location: { country },
      activeChannels: channels,
      ...(onboarded ? { offer: "Sourdough", audience: "Locals", onboardingCompletedAt: now } : {}),
    });
    for (const platform of connected) {
      await socialAccountModel.create({
        workspaceId: ws.id, ownerId: owner.id, platform, externalAccountId: `${platform}_${ws.id}`, displayName: name,
      });
    }
    return workspaceModel.findById(ws.id);
  }

  const published = (ws, daysAgo, extra = {}) =>
    Post.create({
      workspaceId: ws.id,
      authorId: owner.id,
      channel: "facebook",
      status: "published",
      publishedAt: new Date(now.getTime() - daysAgo * DAY),
      content: { title: `Post ${daysAgo}`, body: "Bread" },
      ...extra,
    });

  const opportunitiesOf = (ws) => opportunityModel.Opportunity.find({ workspaceId: ws.id }).lean();

  /**
   * A full run (and the endpoint) goes over every workspace in the database.
   * Tests point at a throwaway one, but in case one is ever shared, keep full
   * runs to the workspaces this suite made, so nothing else is expired or added.
   */
  function keepFullRunsToThisSuite() {
    const realFind = workspaceModel.find;
    const spies = [
      jest.spyOn(workspaceModel, "find").mockImplementation((query = {}) =>
        realFind({ ...query, _id: { $in: workspaceIds } })
      ),
      jest.spyOn(opportunityModel, "expirePending").mockImplementation(async (at = new Date()) => {
        const res = await opportunityModel.Opportunity.updateMany(
          { workspaceId: { $in: workspaceIds }, status: { $in: ["pending", "ready"] }, expiresAt: { $ne: null, $lte: at } },
          { $set: { status: "expired" } }
        );
        return res.modifiedCount || 0;
      }),
    ];
    return () => spies.forEach((spy) => spy.mockRestore());
  }

  const upcoming = (ws, status, extra = {}) =>
    Post.create({ workspaceId: ws.id, authorId: owner.id, channel: "instagram", status, content: { body: "On its way" }, ...extra });

  /** Backdates a post's updatedAt, as if it had sat untouched since. */
  const lastTouched = (post, at) =>
    Post.collection.updateOne({ _id: post._id }, { $set: { updatedAt: at } });

  // The run now drafts too (#24.3): by default the AI writes nothing, so these tests are about the triggers alone.
  beforeEach(() => llmAdapterRegistry.register("ai-service", new StubLlm()));
  afterEach(() => llmAdapterRegistry.resetDefaults());

  beforeAll(async () => {
    await setupTestDB();
    await opportunityModel.Opportunity.init(); // the unique dedupe index
    owner = await person("Owner");
    editor = await person("Editor");
  });

  afterAll(async () => {
    // If the database never connected there's nothing to tidy, and waiting on it would only time out.
    if (mongoose.connection.readyState !== 1) return;
    await opportunityModel.Opportunity.deleteMany({ workspaceId: { $in: workspaceIds } });
    const posts = await Post.find({ workspaceId: { $in: workspaceIds } }, { _id: 1 }).lean();
    await PostMetrics.deleteMany({ postId: { $in: posts.map((p) => p._id) } });
    await Post.deleteMany({ workspaceId: { $in: workspaceIds } });
    await notificationSettingsModel.NotificationSettings.deleteMany({ workspaceId: { $in: workspaceIds } });
    await socialAccountModel.SocialAccount.deleteMany({ workspaceId: { $in: workspaceIds } });
    await businessProfileModel.BusinessProfile.deleteMany({ workspaceId: { $in: workspaceIds } });
    await membershipModel.Membership.deleteMany({ workspaceId: { $in: workspaceIds } });
    await workspaceModel.Workspace.deleteMany({ _id: { $in: workspaceIds } });
    await mongoose.connection.collection("users").deleteMany({ _id: { $in: userIds } });
    await teardownTestDB();
  });

  it("stores each opportunity once, however many times it runs", async () => {
    const ws = await business("Twice Bakery");
    await published(ws, 9); // a posting gap too

    const first = await runForWorkspace(ws, now);
    expect(first.created).toBeGreaterThanOrEqual(3); // Christmas Eve, Christmas Day, the gap
    expect(first.duplicates).toBe(0);

    const second = await runForWorkspace(ws, new Date(now.getTime() + HOUR));
    expect(second.created).toBe(0);
    expect(second.duplicates).toBe(first.created);

    // Two runs at once (e.g. a Scheduler retry) don't make duplicates either.
    await Promise.all([runForWorkspace(ws, now), runForWorkspace(ws, now)]);
    const stored = await opportunitiesOf(ws);
    expect(stored).toHaveLength(first.created);
    expect(new Set(stored.map((o) => o.dedupeKey)).size).toBe(stored.length);
  });

  it("stores what #24.3 needs: pending, expiry, channel and recipient", async () => {
    const ws = await business("Fields Bakery");
    await runForWorkspace(ws, now);
    const christmas = (await opportunitiesOf(ws)).find((o) => o.dedupeKey === "calendar_moment:holiday:christmas_day:2026-12-25");
    expect(christmas).toMatchObject({
      triggerType: "calendar_moment",
      status: "pending",
      targetChannel: "instagram", // the profile's first channel
      recipientUserId: owner.id, // no recipients chosen: the owner
      snoozedUntil: null,
      sourceReference: { entityType: "holiday", entityId: "GB:christmas_day" },
    });
    expect(christmas.expiresAt.toISOString()).toBe("2026-12-25T23:59:59.999Z");
  });

  it("sends a spike's follow-up to the spiking post's channel", async () => {
    const ws = await business("Spike Bakery", { connected: ["instagram", "linkedin"] });
    const scores = [40, 10, 10, 12, 8];
    for (const [i, likes] of scores.entries()) {
      const post = await published(ws, i + 1, { channel: i === 0 ? "linkedin" : "facebook" });
      await PostMetrics.create({ postId: post.id, likes, captureTime: new Date(now.getTime() - 3 * HOUR) });
    }
    await runForWorkspace(ws, now);
    const spikes = (await opportunitiesOf(ws)).filter((o) => o.triggerType === "performance_spike");
    expect(spikes).toHaveLength(1);
    expect(spikes[0].targetChannel).toBe("linkedin");
  });

  it("sends to the first chosen recipient who's still a member, else the owner", async () => {
    const ws = await business("Recipient Bakery");
    await membershipModel.create({ workspaceId: ws.id, userId: editor.id, role: "editor", status: "active" });
    await notificationSettingsModel.create({ workspaceId: ws.id, nudgeRecipients: ["usr_gone", editor.id] });
    await runForWorkspace(ws, now);
    expect((await opportunitiesOf(ws)).every((o) => o.recipientUserId === editor.id)).toBe(true);

    await membershipModel.Membership.updateOne({ workspaceId: ws.id, userId: editor.id }, { status: "removed" });
    await opportunityModel.Opportunity.deleteMany({ workspaceId: ws.id });
    await runForWorkspace(ws, now);
    expect((await opportunitiesOf(ws)).every((o) => o.recipientUserId === owner.id)).toBe(true);
  });

  it("skips a workspace that hasn't finished onboarding, or has nothing connected to publish to", async () => {
    const halfMade = await business("Half-made Bakery", { onboarded: false });
    expect(await runForWorkspace(halfMade, now)).toMatchObject({ skipped: true, created: 0 });
    expect(await opportunitiesOf(halfMade)).toHaveLength(0);

    const unconnected = await business("Offline Bakery", { connected: [] });
    expect(await runForWorkspace(unconnected, now)).toMatchObject({ skipped: true, created: 0 });
    expect(await opportunitiesOf(unconnected)).toHaveLength(0);
  });

  it("only targets a channel that has a connected account", async () => {
    // The profile lists Instagram first, but only Facebook is connected.
    const ws = await business("Facebook-only Bakery", { channels: ["instagram", "facebook"], connected: ["facebook"] });
    await runForWorkspace(ws, now);
    const stored = await opportunitiesOf(ws);
    expect(stored.length).toBeGreaterThan(0);
    expect(stored.every((o) => o.targetChannel === "facebook")).toBe(true);
  });

  it("sends a spike's follow-up elsewhere if its channel is no longer connected", async () => {
    const ws = await business("Moved Bakery", { connected: ["instagram"] });
    for (const [i, likes] of [40, 10, 10, 12, 8].entries()) {
      const post = await published(ws, i + 1, { channel: i === 0 ? "linkedin" : "instagram" });
      await PostMetrics.create({ postId: post.id, likes, captureTime: new Date(now.getTime() - 3 * HOUR) });
    }
    await runForWorkspace(ws, now);
    const spike = (await opportunitiesOf(ws)).find((o) => o.triggerType === "performance_spike");
    expect(spike.targetChannel).toBe("instagram");
  });

  it("stores the spike's channel in its standard form", async () => {
    const ws = await business("Alias Bakery", { connected: ["instagram", "gbp"] });
    for (const [i, likes] of [40, 10, 10, 12, 8].entries()) {
      const post = await published(ws, i + 1, { channel: "instagram" });
      // Older posts may have stored a channel the old way.
      if (i === 0) await Post.collection.updateOne({ _id: post._id }, { $set: { channel: "Google_Business" } });
      await PostMetrics.create({ postId: post.id, likes, captureTime: new Date(now.getTime() - 3 * HOUR) });
    }
    await runForWorkspace(ws, now);
    const spike = (await opportunitiesOf(ws)).find((o) => o.triggerType === "performance_spike");
    expect(spike.targetChannel).toBe("gbp");
  });

  it("ignores simulated (sandbox) metrics when looking for a spike", async () => {
    const ws = await business("Sandbox Bakery");
    for (const [i, likes] of [40, 10, 10, 12, 8].entries()) {
      const post = await published(ws, i + 1, { channel: "instagram" });
      await PostMetrics.create({
        postId: post.id, likes, simulated: i === 0, captureTime: new Date(now.getTime() - 3 * HOUR),
      });
    }
    await runForWorkspace(ws, now);
    // Without the made-up 40, only four posts have real numbers: too few to call anything a spike.
    expect((await opportunitiesOf(ws)).filter((o) => o.triggerType === "performance_spike")).toHaveLength(0);
  });

  describe("what counts as a post on its way out", () => {
    const gapsOf = async (ws) => (await opportunitiesOf(ws)).filter((o) => o.triggerType === "posting_gap");
    // Each case: nothing published for 9 days (a gap nudge is due) and one post in the given state.
    const cases = [
      ["waiting for approval, with a time", "pending_approval", { scheduledAt: new Date(now.getTime() + 2 * 24 * 3600 * 1000) }],
      ["waiting for approval, without a time", "pending_approval", { scheduledAt: null }],
      ["approved, without a time", "approved", { scheduledAt: null }],
      ["being published", "publishing", { scheduledAt: new Date(now.getTime() - 60 * 1000) }],
    ];
    it.each(cases)("counts a post %s", async (label, status, extra) => {
      const ws = await business(`Upcoming ${label}`, { country: "Atlantis" });
      await published(ws, 9);
      await upcoming(ws, status, extra);
      await runForWorkspace(ws, now);
      expect(await gapsOf(ws)).toHaveLength(0);
    });

    it("doesn't let a post left unapproved for weeks, or stuck publishing, silence the nudge", async () => {
      const ws = await business("Forgotten Bakery", { country: "Atlantis" });
      await published(ws, 30);
      const unapproved = await upcoming(ws, "pending_approval", { scheduledAt: null });
      await lastTouched(unapproved, new Date(now.getTime() - 8 * DAY));
      const stuck = await upcoming(ws, "publishing", { scheduledAt: new Date(now.getTime() - 3 * DAY) });
      await lastTouched(stuck, new Date(now.getTime() - 2 * DAY));
      await runForWorkspace(ws, now);
      expect(await gapsOf(ws)).toHaveLength(1);
    });

    it("doesn't count a scheduled post more than 7 days away", async () => {
      const ws = await business("Far Bakery", { country: "Atlantis" });
      await published(ws, 9);
      await upcoming(ws, "scheduled", { scheduledAt: new Date(now.getTime() + 10 * DAY) });
      await runForWorkspace(ws, now);
      expect(await gapsOf(ws)).toHaveLength(1);
    });
  });

  it("retires a pending gap nudge once the gap has closed", async () => {
    const ws = await business("Back Bakery", { country: "Atlantis" });
    await published(ws, 9);
    await runForWorkspace(ws, now);
    const [gap] = (await opportunitiesOf(ws)).filter((o) => o.triggerType === "posting_gap");
    expect(gap.status).toBe("pending");

    await published(ws, 0, { channel: "instagram" }); // they posted, and the week is now filled
    await Post.create({
      workspaceId: ws.id, authorId: owner.id, channel: "instagram", status: "scheduled",
      scheduledAt: new Date(now.getTime() + 3 * DAY), content: { body: "Next week" },
    });
    const result = await runForWorkspace(ws, new Date(now.getTime() + HOUR));
    expect(result.expired).toBe(1); // counted in the run's summary
    const after = await opportunityModel.Opportunity.findById(gap._id).lean();
    expect(after.status).toBe("expired");
  });

  it("uses the workspace's own posting-gap days", async () => {
    const ws = await business("Patient Bakery", { country: "Atlantis" }); // default list: nothing near
    await published(ws, 9);
    await notificationSettingsModel.create({ workspaceId: ws.id, postingGapDays: 14 });
    await runForWorkspace(ws, now);
    const gaps = (await opportunitiesOf(ws)).map((o) => o.dedupeKey);
    expect(gaps).toEqual(["posting_gap:empty_week:2026-12-14"]); // not "no_recent_post" at 9 of 14 days
  });

  it("marks pending opportunities expired once their time has passed, and leaves the rest", async () => {
    const ws = await business("Expiry Bakery");
    const old = await opportunityModel.create({
      workspaceId: ws.id, triggerType: "calendar_moment", dedupeKey: "x:old", status: "pending", expiresAt: new Date(now.getTime() - HOUR),
    });
    const sent = await opportunityModel.create({
      workspaceId: ws.id, triggerType: "calendar_moment", dedupeKey: "x:sent", status: "sent", expiresAt: new Date(now.getTime() - HOUR),
    });
    const later = await opportunityModel.create({
      workspaceId: ws.id, triggerType: "calendar_moment", dedupeKey: "x:later", status: "pending", expiresAt: new Date(now.getTime() + HOUR),
    });
    await opportunityModel.expirePending(now);
    const byId = Object.fromEntries((await opportunitiesOf(ws)).map((o) => [o._id, o.status]));
    expect(byId[old.id]).toBe("expired");
    expect(byId[sent.id]).toBe("sent");
    expect(byId[later.id]).toBe("pending");
  });

  it("drafts, scores and readies what the triggers found, in the same run (#24.3)", async () => {
    llmAdapterRegistry.register("ai-service", new StubLlm("Christmas Eve loaves, baked fresh this morning."));
    const ws = await business("Hourly Bakery");
    const result = await runForWorkspace(ws, now, { draft: true });
    expect(result.created).toBeGreaterThan(0);
    expect(result.ready).toBeGreaterThan(0);
    const ready = (await opportunitiesOf(ws)).filter((o) => o.status === "ready");
    expect(ready.length).toBe(result.ready);
    for (const o of ready) {
      expect(await Post.findById(o.linkedDraftId).lean()).toMatchObject({ status: "draft", origin: "opportunity", channel: o.targetChannel });
    }
  });

  it("only drafts when OPPORTUNITY_DRAFTING_ENABLED is \"true\"", async () => {
    llmAdapterRegistry.register("ai-service", new StubLlm("Christmas Eve loaves, baked fresh this morning."));
    const saved = process.env.OPPORTUNITY_DRAFTING_ENABLED;
    const restore = keepFullRunsToThisSuite();
    try {
      delete process.env.OPPORTUNITY_DRAFTING_ENABLED;
      const off = await business("Switched-off Bakery");
      const quiet = await runOpportunityTriggers({ now });
      expect(quiet).toMatchObject({ drafted: 0, ready: 0, suppressed: 0 });
      expect(quiet.created).toBeGreaterThan(0);
      expect((await opportunitiesOf(off)).every((o) => o.status === "pending" && !o.draft)).toBe(true);
      expect(await Post.countDocuments({ workspaceId: off.id, origin: "opportunity" })).toBe(0);

      process.env.OPPORTUNITY_DRAFTING_ENABLED = "true";
      const on = await runOpportunityTriggers({ now });
      expect(on.ready).toBeGreaterThan(0);
      expect((await opportunitiesOf(off)).some((o) => o.status === "ready")).toBe(true);
    } finally {
      restore();
      if (saved === undefined) delete process.env.OPPORTUNITY_DRAFTING_ENABLED;
      else process.env.OPPORTUNITY_DRAFTING_ENABLED = saved;
    }
  });

  it("only sends when OPPORTUNITY_SENDING_ENABLED is \"true\", and counts what went out (#24.4)", async () => {
    const sender = require("../src/services/opportunities/sender");
    const sendDue = jest.spyOn(sender, "sendDue").mockResolvedValue({ sent: 2, sendFailed: 1 });
    const sendDueApprovals = jest.spyOn(sender, "sendDueApprovals").mockResolvedValue(1);
    const saved = process.env.OPPORTUNITY_SENDING_ENABLED;
    try {
      const ws = await business("Quiet Bakery");
      delete process.env.OPPORTUNITY_SENDING_ENABLED;
      expect(await runForWorkspace(ws, now)).toMatchObject({ sent: 0, sendFailed: 0, approvalsSent: 0 });
      expect(sendDue).not.toHaveBeenCalled();
      expect(sendDueApprovals).not.toHaveBeenCalled();

      process.env.OPPORTUNITY_SENDING_ENABLED = "true";
      expect(await runForWorkspace(ws, now)).toMatchObject({ sent: 2, sendFailed: 1, approvalsSent: 1 });

      sendDue.mockRejectedValue(new Error("boom"));
      expect(await runForWorkspace(ws, now)).toMatchObject({ sent: 0, sendingFailed: true });
    } finally {
      sendDue.mockRestore();
      sendDueApprovals.mockRestore();
      if (saved === undefined) delete process.env.OPPORTUNITY_SENDING_ENABLED;
      else process.env.OPPORTUNITY_SENDING_ENABLED = saved;
    }
  });

  it("keeps what the triggers found when drafting fails, and counts the workspace as failed", async () => {
    const pipelineModule = require("../src/services/opportunities/pipeline");
    const spy = jest.spyOn(pipelineModule, "processWorkspace").mockRejectedValue(new Error("boom"));
    try {
      const ws = await business("Wobbly Bakery");
      const result = await runForWorkspace(ws, now, { draft: true });
      expect(result).toMatchObject({ draftingFailed: true, ready: 0 });
      expect(result.created).toBeGreaterThan(0);
      expect((await opportunitiesOf(ws)).length).toBe(result.created);
    } finally {
      spy.mockRestore();
    }
  });

  it("still removes an expired opportunity's untouched draft after drafting is switched off", async () => {
    llmAdapterRegistry.register("ai-service", new StubLlm("Christmas Eve loaves, baked fresh this morning."));
    const ws = await business("Paused Bakery");
    await runForWorkspace(ws, now, { draft: true });
    const ready = (await opportunitiesOf(ws)).find((o) => o.status === "ready");
    await opportunityModel.expirePending(new Date(ready.expiresAt.getTime() + 1));
    await runForWorkspace(ws, new Date(ready.expiresAt.getTime() + HOUR), { draft: false });
    expect(await Post.findById(ready.linkedDraftId).lean()).toBeNull();
  });

  it("retires a ready gap nudge too, once the gap has closed", async () => {
    llmAdapterRegistry.register("ai-service", new StubLlm("Back with fresh bread today."));
    const ws = await business("Ready Gap Bakery", { country: "Atlantis" });
    await published(ws, 9);
    await runForWorkspace(ws, now, { draft: true });
    const [gap] = (await opportunitiesOf(ws)).filter((o) => o.triggerType === "posting_gap");
    expect(gap.status).toBe("ready");

    await published(ws, 0, { channel: "instagram" });
    await upcoming(ws, "scheduled", { scheduledAt: new Date(now.getTime() + 3 * DAY) });
    await runForWorkspace(ws, new Date(now.getTime() + HOUR), { draft: true });
    expect((await opportunityModel.Opportunity.findById(gap._id).lean()).status).toBe("expired");
    // Its suggested draft was never touched, so it's gone too.
    expect(await Post.findById(gap.linkedDraftId).lean()).toBeNull();
  });

  it("leaves archived workspaces out of a full run", async () => {
    const ws = await business("Closed Bakery");
    await workspaceModel.Workspace.updateOne({ _id: ws.id }, { status: "archived" });
    const restore = keepFullRunsToThisSuite();
    const summary = await runOpportunityTriggers({ now }).finally(restore);
    expect(summary.failed).toBe(0);
    expect(await opportunitiesOf(ws)).toHaveLength(0);
  });

  describe("internal endpoint", () => {
    const run = () => request(app).post("/api/v1/internal/opportunities/run");
    const saved = process.env.OPPORTUNITY_JOB_SECRET;
    let restore;
    beforeEach(() => {
      process.env.OPPORTUNITY_JOB_SECRET = "test_job_secret";
      restore = keepFullRunsToThisSuite();
    });
    afterEach(() => restore?.());
    afterAll(() => {
      if (saved === undefined) delete process.env.OPPORTUNITY_JOB_SECRET;
      else process.env.OPPORTUNITY_JOB_SECRET = saved;
    });

    it("refuses a call without the secret, or with the wrong one", async () => {
      expect((await run()).status).toBe(401);
      expect((await run().set("X-SteadyPost-Job-Secret", "wrong")).status).toBe(401);
      // A signed-in person isn't enough either.
      expect((await run().set("Authorization", `Bearer ${createToken(owner)}`)).status).toBe(401);
    });

    it("is off when the server has no secret", async () => {
      delete process.env.OPPORTUNITY_JOB_SECRET;
      const res = await run().set("X-SteadyPost-Job-Secret", "anything");
      expect(res.status).toBe(503);
      expect(res.body.code).toBe("JOBS_NOT_CONFIGURED");
    });

    it("runs the triggers with the secret and says what it did", async () => {
      const res = await run().set("X-SteadyPost-Job-Secret", "test_job_secret");
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        workspaces: expect.any(Number),
        skipped: expect.any(Number),
        created: expect.any(Number),
        duplicates: expect.any(Number),
        expired: expect.any(Number),
        drafted: expect.any(Number),
        ready: expect.any(Number),
        suppressed: expect.any(Number),
        sent: 0,
        sendFailed: 0,
        approvalsSent: 0,
        failed: 0,
      });
    });
  });

  describe("posting-gap setting", () => {
    it("accepts a whole number of days from 1 to 60, and refuses anything else", async () => {
      const ws = await business("Settings Bakery");
      const put = (body) =>
        request(app)
          .put("/api/v1/business-profile/notifications")
          .set({ Authorization: `Bearer ${createToken(owner)}`, "X-Workspace-Id": ws.id })
          .send(body);
      const ok = await put({ postingGapDays: 10 });
      expect(ok.status).toBe(200);
      expect(ok.body.postingGapDays).toBe(10);
      for (const bad of [0, 61, 2.5, "7"]) expect((await put({ postingGapDays: bad })).status).toBe(400);
    });

    it("keeps the time zone when the app saves quiet hours without it, and refuses a made-up zone", async () => {
      const ws = await business("Zone Bakery");
      const put = (body) =>
        request(app)
          .put("/api/v1/business-profile/notifications")
          .set({ Authorization: `Bearer ${createToken(owner)}`, "X-Workspace-Id": ws.id })
          .send(body);
      expect((await put({ quietHours: { enabled: true, start: "22:00", end: "08:00", timeZone: "Africa/Harare" } })).status).toBe(200);
      const res = await put({ dailyCap: 4, quietHours: { enabled: true, start: "21:00", end: "07:00" } });
      expect(res.body.quietHours).toMatchObject({ enabled: true, start: "21:00", end: "07:00", timeZone: "Africa/Harare" });
      expect(res.body.dailyCap).toBe(4);
      expect((await put({ quietHours: { timeZone: "Mars/Olympus" } })).status).toBe(400);
    });

    it("refuses quiet hours or channels that aren't an object, or a value of the wrong kind, and keeps what was saved", async () => {
      const ws = await business("Strict Bakery");
      const put = (body) =>
        request(app)
          .put("/api/v1/business-profile/notifications")
          .set({ Authorization: `Bearer ${createToken(owner)}`, "X-Workspace-Id": ws.id })
          .send(body);
      expect((await put({ quietHours: { enabled: true, timeZone: "Africa/Harare" }, channels: { telegram: true } })).status).toBe(200);
      for (const bad of [{ quietHours: null }, { quietHours: "bad" }, { channels: [] }, { channels: false }]) {
        expect((await put(bad)).status).toBe(400);
      }
      expect((await put({ sensitivityLevel: "max" })).status).toBe(400);
      expect((await put({ quietHours: { enabled: "maybe" } })).status).toBe(400);
      const kept = await notificationSettingsModel.findByWorkspaceId(ws.id);
      expect(kept.quietHours).toMatchObject({ enabled: true, timeZone: "Africa/Harare" });
      expect(kept.channels.telegram).toBe(true);
      expect(kept.sensitivityLevel).toBe("medium");
    });
  });
});
