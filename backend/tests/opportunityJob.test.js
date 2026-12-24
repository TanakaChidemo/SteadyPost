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
  const suiteStart = new Date();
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

  beforeAll(async () => {
    await setupTestDB();
    await opportunityModel.Opportunity.init(); // the unique dedupe index
    owner = await person("Owner");
    editor = await person("Editor");
  });

  afterAll(async () => {
    await opportunityModel.Opportunity.deleteMany({ workspaceId: { $in: workspaceIds } });
    // The endpoint test runs over every workspace in the test database: tidy up what it made.
    await opportunityModel.Opportunity.deleteMany({ createdAt: { $gte: suiteStart } });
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

  it("counts a post waiting for approval as coming up", async () => {
    const ws = await business("Waiting Bakery", { country: "Atlantis" });
    await published(ws, 9);
    await Post.create({
      workspaceId: ws.id, authorId: owner.id, channel: "instagram", status: "pending_approval",
      scheduledAt: new Date(now.getTime() + 2 * DAY), content: { body: "Weekend bake" },
    });
    await runForWorkspace(ws, now);
    expect((await opportunitiesOf(ws)).filter((o) => o.triggerType === "posting_gap")).toHaveLength(0);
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
    await runForWorkspace(ws, new Date(now.getTime() + HOUR));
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

  it("leaves archived workspaces out of a full run", async () => {
    const ws = await business("Closed Bakery");
    await workspaceModel.Workspace.updateOne({ _id: ws.id }, { status: "archived" });
    const summary = await runOpportunityTriggers({ now });
    expect(summary.failed).toBe(0);
    expect(await opportunitiesOf(ws)).toHaveLength(0);
  });

  describe("internal endpoint", () => {
    const run = () => request(app).post("/api/v1/internal/opportunities/run");
    const saved = process.env.OPPORTUNITY_JOB_SECRET;
    beforeEach(() => {
      process.env.OPPORTUNITY_JOB_SECRET = "test_job_secret";
    });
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
  });
});
