const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const { setupTestDB, teardownTestDB, createToken } = require("./testHelpers");
const { pinDate } = require("./pinDate");
const userModel = require("../src/models/user.model");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const businessProfileModel = require("../src/models/businessProfile.model");
const socialAccountModel = require("../src/models/socialAccount.model");
const campaignModel = require("../src/models/campaign.model");
const postModel = require("../src/models/post.model");
const BaseLlmAdapter = require("../src/services/llm/BaseLlmAdapter");
const { llmAdapterRegistry } = require("../src/services/llm/llmAdapterRegistry");

class FastMonthlyFallbackAdapter extends BaseLlmAdapter {
  constructor() {
    super("test-monthly-fallback");
  }
  async generateCampaignPlan() {
    return null;
  }
  async evaluateTone() {
    return null;
  }
}

jest.setTimeout(60000);

// The months below are hard-coded, so "today" has to stay before them.
pinDate("2026-12-15T10:00:00.000Z");

describe("Monthly Content Planner API (#16)", () => {
  let ownerA, editorA, viewerA, workspaceA;
  let ownerAToken, editorAToken, viewerAToken;

  beforeAll(async () => {
    llmAdapterRegistry.register("test-monthly-fallback", new FastMonthlyFallbackAdapter());
    llmAdapterRegistry.setDefault("test-monthly-fallback");
    await setupTestDB();
    const ts = Date.now();

    ownerA = await userModel.create({ email: `m16_owner_${ts}@example.com`, name: "Owner M16" });
    editorA = await userModel.create({ email: `m16_editor_${ts}@example.com`, name: "Editor M16" });
    viewerA = await userModel.create({ email: `m16_viewer_${ts}@example.com`, name: "Viewer M16" });

    workspaceA = await workspaceModel.create({ name: "Oakwood Roasters", ownerId: ownerA.id });

    await membershipModel.create({ workspaceId: workspaceA.id, userId: ownerA.id, role: "owner", status: "active" });
    await membershipModel.create({ workspaceId: workspaceA.id, userId: editorA.id, role: "editor", status: "active" });
    await membershipModel.create({ workspaceId: workspaceA.id, userId: viewerA.id, role: "viewer", status: "active" });

    await businessProfileModel.upsert(workspaceA.id, {
      businessType: "Coffee Roastery",
      offer: "Single-origin beans & pour-over bar",
      audience: "Coffee enthusiasts",
      location: { city: "Austin" },
      tone: ["friendly"],
      activeChannels: ["instagram", "facebook"],
    });

    await socialAccountModel.create({
      workspaceId: workspaceA.id,
      ownerId: ownerA.id,
      platform: "instagram",
      externalAccountId: `ig_m16_${ts}`,
      displayName: "@oakwoodroasters",
      linkedBy: ownerA.id,
    });

    ownerAToken = createToken({ ...ownerA, activeWorkspaceId: workspaceA.id });
    editorAToken = createToken({ ...editorA, activeWorkspaceId: workspaceA.id });
    viewerAToken = createToken({ ...viewerA, activeWorkspaceId: workspaceA.id });
  });

  afterAll(async () => {
    llmAdapterRegistry.resetDefaults();
    if (workspaceA) {
      const db = mongoose.connection;
      await postModel.Post.deleteMany({ workspaceId: workspaceA.id });
      await campaignModel.Campaign.deleteMany({ workspaceId: workspaceA.id });
      await db.collection("approvalevents").deleteMany({ workspaceId: workspaceA.id });
      await db.collection("businessprofiles").deleteMany({ workspaceId: workspaceA.id });
      await db.collection("socialaccounts").deleteMany({ workspaceId: workspaceA.id });
      await membershipModel.Membership.deleteMany({ workspaceId: workspaceA.id });
      await workspaceModel.Workspace.deleteMany({ _id: workspaceA.id });
      await userModel.User.deleteMany({ _id: { $in: [ownerA.id, editorA.id, viewerA.id] } });
    }
    await teardownTestDB();
  });

  it("returns seasonal & local event suggestions for a target month", async () => {
    const res = await request(app)
      .get("/api/v1/campaigns/monthly-suggestions?month=2027-03")
      .set("Authorization", `Bearer ${viewerAToken}`);

    expect(res.status).toBe(200);
    expect(res.body.month).toBe("2027-03");
    expect(res.body.categories).toHaveLength(4);
    expect(res.body.events.some((e) => e.title.includes("Austin"))).toBe(true);
  });

  it("generates a monthly plan preview without persisting when save=false, and blocks viewers", async () => {
    const viewerRes = await request(app)
      .post("/api/v1/campaigns/monthly-plan")
      .set("Authorization", `Bearer ${viewerAToken}`)
      .send({ month: "2027-03" });
    expect(viewerRes.status).toBe(403);

    const res = await request(app)
      .post("/api/v1/campaigns/monthly-plan")
      .set("Authorization", `Bearer ${editorAToken}`)
      .send({
        month: "2027-03",
        postsPerWeek: 4,
        events: [{ title: "SXSW Coffee Pop-Up", date: "2027-03-14" }],
        promotions: [{ title: "Spring Single Origin Launch" }],
        offers: [{ title: "Free Pastry with Pour-Over", codeOrCta: "Mention SPRING" }],
        testimonials: [{ quote: "Best pour-over in Austin!", author: "Jordan" }],
        save: false,
      });

    expect(res.status).toBe(200);
    expect(res.body.plan.planType).toBe("monthly");
    expect(res.body.plan.month).toBe("2027-03");
    expect(res.body.plan.posts.length).toBeGreaterThanOrEqual(16);
    expect(res.body.plan.categoryBreakdown.seasonal).toBeGreaterThan(0);
    expect(res.body.plan.categoryBreakdown.promotion).toBeGreaterThan(0);
    expect(res.body.plan.categoryBreakdown.offer).toBeGreaterThan(0);
    expect(res.body.plan.categoryBreakdown.testimonial).toBeGreaterThan(0);

    const count = await campaignModel.Campaign.countDocuments({ workspaceId: workspaceA.id });
    expect(count).toBe(0);
  });

  it("persists a monthly plan as a Campaign + scheduled draft Posts and supports bulk approval", async () => {
    const saveRes = await request(app)
      .post("/api/v1/campaigns/monthly-plan")
      .set("Authorization", `Bearer ${editorAToken}`)
      .send({
        month: "2027-04",
        name: "April Roastery Plan",
        channels: ["instagram", "facebook"],
        postsPerWeek: 4,
        save: true,
      });

    expect(saveRes.status).toBe(201);
    expect(saveRes.body.campaign.planType).toBe("monthly");
    expect(saveRes.body.campaign.name).toBe("April Roastery Plan");
    expect(saveRes.body.posts.length).toBeGreaterThanOrEqual(16);
    expect(saveRes.body.posts.every((p) => p.origin === "campaign" && p.status === "draft")).toBe(true);

    const campId = saveRes.body.campaign.id;

    // Editor submits all for approval
    const submitRes = await request(app)
      .post(`/api/v1/campaigns/${campId}/submit-all`)
      .set("Authorization", `Bearer ${editorAToken}`)
      .send({});
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.submittedCount).toBe(saveRes.body.posts.length);

    // Owner approves all -> posts become scheduled for the month (#10 + #18)
    const approveRes = await request(app)
      .post(`/api/v1/campaigns/${campId}/approve-all`)
      .set("Authorization", `Bearer ${ownerAToken}`)
      .send({});
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.approvedCount).toBe(saveRes.body.posts.length);
    expect(approveRes.body.campaign.status).toBe("active");
    expect(approveRes.body.approved.every((p) => p.status === "scheduled")).toBe(true);
  });
});
