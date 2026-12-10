const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const { setupTestDB, teardownTestDB, createToken } = require("./testHelpers");
const userModel = require("../src/models/user.model");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const businessProfileModel = require("../src/models/businessProfile.model");
const socialAccountModel = require("../src/models/socialAccount.model");
const campaignModel = require("../src/models/campaign.model");
const postModel = require("../src/models/post.model");
const BaseLlmAdapter = require("../src/services/llm/BaseLlmAdapter");
const { llmAdapterRegistry } = require("../src/services/llm/llmAdapterRegistry");

class FastLocalFallbackAdapter extends BaseLlmAdapter {
  constructor() {
    super("test-fast-fallback");
  }
  async generateCampaignPlan() {
    return null;
  }
  async evaluateTone() {
    return null;
  }
}

jest.setTimeout(60000);

describe("F02 (#14): Goal-Based Campaign Planner API", () => {
  let ownerA, editorA, viewerA, workspaceA;
  let ownerB, workspaceB;
  let ownerAToken, editorAToken, viewerAToken, ownerBToken;
  let igAccountA, fbAccountB;

  beforeAll(async () => {
    llmAdapterRegistry.register("test-fast-fallback", new FastLocalFallbackAdapter());
    llmAdapterRegistry.setDefault("test-fast-fallback");
    await setupTestDB();
    const ts = Date.now();

    ownerA = await userModel.create({ email: `f02_owner_a_${ts}@example.com`, name: "Owner A" });
    editorA = await userModel.create({ email: `f02_editor_a_${ts}@example.com`, name: "Editor A" });
    viewerA = await userModel.create({ email: `f02_viewer_a_${ts}@example.com`, name: "Viewer A" });
    ownerB = await userModel.create({ email: `f02_owner_b_${ts}@example.com`, name: "Owner B" });

    workspaceA = await workspaceModel.create({ name: "Sunrise Bakery", ownerId: ownerA.id });
    workspaceB = await workspaceModel.create({ name: "Other Cafe", ownerId: ownerB.id });

    await membershipModel.create({ workspaceId: workspaceA.id, userId: ownerA.id, role: "owner", status: "active" });
    await membershipModel.create({ workspaceId: workspaceA.id, userId: editorA.id, role: "editor", status: "active" });
    await membershipModel.create({ workspaceId: workspaceA.id, userId: viewerA.id, role: "viewer", status: "active" });
    await membershipModel.create({ workspaceId: workspaceB.id, userId: ownerB.id, role: "owner", status: "active" });

    await businessProfileModel.upsert(workspaceA.id, {
      businessType: "Artisan Bakery",
      offer: "Fresh sourdough & weekend pastry boxes",
      audience: "Local families and remote workers",
      tone: ["friendly"],
      activeChannels: ["instagram", "facebook"],
    });

    igAccountA = await socialAccountModel.create({
      workspaceId: workspaceA.id,
      ownerId: ownerA.id,
      platform: "instagram",
      externalAccountId: `ig_f02_${ts}`,
      displayName: "@sunrisebakery",
      linkedBy: ownerA.id,
    });

    fbAccountB = await socialAccountModel.create({
      workspaceId: workspaceB.id,
      ownerId: ownerB.id,
      platform: "facebook",
      externalAccountId: `fb_f02_b_${ts}`,
      displayName: "Other Cafe FB",
      linkedBy: ownerB.id,
    });

    ownerAToken = createToken({ ...ownerA, activeWorkspaceId: workspaceA.id });
    editorAToken = createToken({ ...editorA, activeWorkspaceId: workspaceA.id });
    viewerAToken = createToken({ ...viewerA, activeWorkspaceId: workspaceA.id });
    ownerBToken = createToken({ ...ownerB, activeWorkspaceId: workspaceB.id });
  });

  afterAll(async () => {
    llmAdapterRegistry.resetDefaults();
    if (!workspaceA || !workspaceB) {
      await teardownTestDB();
      return;
    }
    const wsIds = [workspaceA.id, workspaceB.id];
    const userIds = [ownerA.id, editorA.id, viewerA.id, ownerB.id];
    const db = mongoose.connection;
    await postModel.Post.deleteMany({ workspaceId: { $in: wsIds } });
    await campaignModel.Campaign.deleteMany({ workspaceId: { $in: wsIds } });
    await db.collection("approvalevents").deleteMany({ workspaceId: { $in: wsIds } });
    await db.collection("businessprofiles").deleteMany({ workspaceId: { $in: wsIds } });
    await db.collection("socialaccounts").deleteMany({ workspaceId: { $in: wsIds } });
    await membershipModel.Membership.deleteMany({ workspaceId: { $in: wsIds } });
    await workspaceModel.Workspace.deleteMany({ _id: { $in: wsIds } });
    await db.collection("users").deleteMany({ _id: { $in: userIds } });
    await teardownTestDB();
  });

  it("generates an editable preview plan without persisting when save=false", async () => {
    const res = await request(app)
      .post("/api/v1/campaigns/plan")
      .set("Authorization", `Bearer ${editorAToken}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({
        goal: "Promote our new weekend pastry box subscription",
        channels: ["instagram", "facebook"],
        startDate: "2026-12-15",
        endDate: "2026-12-21",
        postsPerWeek: 5,
        save: false,
      });

    expect(res.status).toBe(200);
    expect(res.body.campaign).toBeUndefined();
    expect(res.body.plan).toBeDefined();
    expect(res.body.plan.posts).toHaveLength(5);
    expect(res.body.plan.channels).toEqual(["instagram", "facebook"]);
    expect(res.body.plan.posts[0].guardrails).toBeDefined();

    // Ensure nothing was persisted
    const existing = await campaignModel.findByWorkspaceId(workspaceA.id);
    expect(existing).toHaveLength(0);
  });

  it("generates and persists a campaign with linked scheduled draft posts when save=true", async () => {
    const res = await request(app)
      .post("/api/v1/campaigns/plan")
      .set("Authorization", `Bearer ${editorAToken}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({
        goal: "Promote our new holiday sourdough pre-order",
        name: "Holiday Sourdough Launch",
        channels: ["instagram", "twitter"],
        startDate: "2026-12-15",
        endDate: "2026-12-21",
        postsPerWeek: 4,
        save: true,
      });

    expect(res.status).toBe(201);
    expect(res.body.campaign.name).toBe("Holiday Sourdough Launch");
    expect(res.body.campaign.status).toBe("planning");
    expect(res.body.campaign.postStats.total).toBe(4);
    expect(res.body.campaign.postStats.draft).toBe(4);
    expect(res.body.posts).toHaveLength(4);

    for (const post of res.body.posts) {
      expect(post.campaignId).toBe(res.body.campaign.id);
      expect(post.origin).toBe("campaign");
      expect(post.status).toBe("draft");
      expect(post.scheduledAt).toBeTruthy();
      if (post.channel === "instagram") {
        expect(post.socialAccountId).toBe(igAccountA.id);
      }
    }
  });

  it("supports creating from reviewed preview, listing, fetching detail, updating, and attaching posts", async () => {
    const createRes = await request(app)
      .post("/api/v1/campaigns")
      .set("Authorization", `Bearer ${ownerAToken}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({
        name: "Custom Spring Campaign",
        goal: "Fill morning coffee hours",
        startDate: "2026-12-20T09:00:00.000Z",
        endDate: "2026-12-27T23:59:59.000Z",
        channels: ["instagram", "gbp"],
        posts: [
          {
            title: "Morning Coffee Deal",
            body: "Stop by before 9am for a fresh pastry + latte pairing!",
            channel: "instagram",
            scheduledAt: "2026-12-22T14:00:00.000Z",
            hashtags: ["#Coffee", "#Bakery"],
          },
          {
            title: "GBP Early Bird",
            body: "Early bird special running all week at Sunrise Bakery.",
            channel: "gbp",
            scheduledAt: "2026-12-21T13:00:00.000Z",
          },
        ],
      });

    expect(createRes.status).toBe(201);
    const campId = createRes.body.id;
    expect(createRes.body.posts).toHaveLength(2);
    // Ordered chronologically by scheduledAt (Dec 21 before Dec 22)
    expect(createRes.body.posts[0].channel).toBe("gbp");
    expect(createRes.body.posts[1].channel).toBe("instagram");

    // List campaigns
    const listRes = await request(app)
      .get("/api/v1/campaigns?status=planning")
      .set("Authorization", `Bearer ${viewerAToken}`)
      .set("X-Workspace-Id", workspaceA.id);

    expect(listRes.status).toBe(200);
    expect(listRes.body.items.some((c) => c.id === campId)).toBe(true);

    // Get detail
    const detailRes = await request(app)
      .get(`/api/v1/campaigns/${campId}`)
      .set("Authorization", `Bearer ${viewerAToken}`)
      .set("X-Workspace-Id", workspaceA.id);

    expect(detailRes.status).toBe(200);
    expect(detailRes.body.posts).toHaveLength(2);
    expect(detailRes.body.posts[0].authorName).toBe("Owner A");

    // Update campaign
    const updateRes = await request(app)
      .put(`/api/v1/campaigns/${campId}`)
      .set("Authorization", `Bearer ${editorAToken}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({ name: "Updated Spring Campaign", status: "paused" });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.name).toBe("Updated Spring Campaign");
    expect(updateRes.body.status).toBe("paused");

    // Attach an existing standalone workspace post + add a new post
    const standalone = await postModel.create({
      workspaceId: workspaceA.id,
      authorId: ownerA.id,
      channel: "facebook",
      status: "draft",
      content: { title: "Standalone Post", body: "Join us this week!" },
    });

    const addRes = await request(app)
      .post(`/api/v1/campaigns/${campId}/posts`)
      .set("Authorization", `Bearer ${editorAToken}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({
        postIds: [standalone.id],
        posts: [
          {
            title: "Extra Reminder",
            body: "Last chance for our morning pastry deal!",
            channel: "facebook",
            scheduledAt: "2026-12-26T15:00:00.000Z",
          },
        ],
      });

    expect(addRes.status).toBe(201);
    expect(addRes.body.attached).toHaveLength(1);
    expect(addRes.body.created).toHaveLength(1);
  });

  it("enforces strict tenant isolation and rejects cross-workspace socialAccountId", async () => {
    const campA = await campaignModel.create({
      workspaceId: workspaceA.id,
      name: "Secret Campaign A",
      goal: "Internal launch",
      status: "planning",
      createdBy: ownerA.id,
    });

    // Workspace B cannot read, edit, delete, or act on Workspace A's campaign
    const getB = await request(app)
      .get(`/api/v1/campaigns/${campA.id}`)
      .set("Authorization", `Bearer ${ownerBToken}`)
      .set("X-Workspace-Id", workspaceB.id);
    expect(getB.status).toBe(404);

    const putB = await request(app)
      .put(`/api/v1/campaigns/${campA.id}`)
      .set("Authorization", `Bearer ${ownerBToken}`)
      .set("X-Workspace-Id", workspaceB.id)
      .send({ name: "Hijacked" });
    expect(putB.status).toBe(404);

    const delB = await request(app)
      .delete(`/api/v1/campaigns/${campA.id}`)
      .set("Authorization", `Bearer ${ownerBToken}`)
      .set("X-Workspace-Id", workspaceB.id);
    expect(delB.status).toBe(404);

    // Workspace A cannot bind Workspace B's social account to a campaign post
    const crossAccountRes = await request(app)
      .post(`/api/v1/campaigns/${campA.id}/posts`)
      .set("Authorization", `Bearer ${ownerAToken}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({
        posts: [
          {
            title: "Cross-tenant attempt",
            body: "Should fail",
            channel: "facebook",
            socialAccountId: fbAccountB.id,
          },
        ],
      });
    expect(crossAccountRes.status).toBe(403);
  });

  it("supports bulk submit-all by editor and bulk approve-all by owner (scheduling dated posts and activating campaign)", async () => {
    const createRes = await request(app)
      .post("/api/v1/campaigns")
      .set("Authorization", `Bearer ${editorAToken}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({
        name: "Approval Flow Campaign",
        goal: "Test bulk approval",
        status: "planning",
        posts: [
          {
            title: "Dated Post",
            body: "Scheduled post in campaign",
            channel: "facebook",
            scheduledAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
          },
          {
            title: "Undated Post",
            body: "Approved without date",
            channel: "facebook",
          },
        ],
      });
    expect(createRes.status).toBe(201);
    const campId = createRes.body.id;

    // Editor submits all drafts
    const submitRes = await request(app)
      .post(`/api/v1/campaigns/${campId}/submit-all`)
      .set("Authorization", `Bearer ${editorAToken}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({ comment: "Ready for weekly review" });

    expect(submitRes.status).toBe(200);
    expect(submitRes.body.submittedCount).toBe(2);

    // Editor cannot bulk-approve (403)
    const editorApproveRes = await request(app)
      .post(`/api/v1/campaigns/${campId}/approve-all`)
      .set("Authorization", `Bearer ${editorAToken}`)
      .set("X-Workspace-Id", workspaceA.id);
    expect(editorApproveRes.status).toBe(403);

    // Owner bulk-approves -> dated post becomes scheduled, undated becomes approved, campaign becomes active
    const approveRes = await request(app)
      .post(`/api/v1/campaigns/${campId}/approve-all`)
      .set("Authorization", `Bearer ${ownerAToken}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({ comment: "Looks great!" });

    expect(approveRes.status).toBe(200);
    expect(approveRes.body.approvedCount).toBe(2);
    expect(approveRes.body.campaign.status).toBe("active");

    const statuses = approveRes.body.approved.map((p) => p.status).sort();
    expect(statuses).toEqual(["approved", "scheduled"]);
  });

  it("unlinks posts by default on delete, and deletes only drafts when deleteDrafts=true", async () => {
    // 1. Default delete unlinks posts
    const camp1 = await campaignModel.create({
      workspaceId: workspaceA.id,
      name: "Unlink Test Campaign",
      goal: "Test unlink",
      createdBy: ownerA.id,
    });
    const post1 = await postModel.create({
      workspaceId: workspaceA.id,
      authorId: ownerA.id,
      campaignId: camp1.id,
      channel: "facebook",
      status: "draft",
      origin: "campaign",
      content: { title: "Keep Me", body: "Should be unlinked" },
    });

    const del1 = await request(app)
      .delete(`/api/v1/campaigns/${camp1.id}`)
      .set("Authorization", `Bearer ${ownerAToken}`)
      .set("X-Workspace-Id", workspaceA.id);
    expect(del1.status).toBe(200);
    expect(del1.body.deletedDraftsCount).toBe(0);
    expect(del1.body.unlinkedCount).toBe(1);

    const post1After = await postModel.findById(post1.id);
    expect(post1After).not.toBeNull();
    expect(post1After.campaignId).toBeNull();

    // 2. deleteDrafts=true deletes drafts but keeps scheduled/published posts unlinked
    const camp2 = await campaignModel.create({
      workspaceId: workspaceA.id,
      name: "Delete Drafts Test Campaign",
      goal: "Test deleteDrafts",
      createdBy: ownerA.id,
    });
    const draftPost = await postModel.create({
      workspaceId: workspaceA.id,
      authorId: ownerA.id,
      campaignId: camp2.id,
      channel: "facebook",
      status: "draft",
      origin: "campaign",
      content: { title: "Draft To Delete", body: "Remove me" },
    });
    const publishedPost = await postModel.create({
      workspaceId: workspaceA.id,
      authorId: ownerA.id,
      campaignId: camp2.id,
      channel: "facebook",
      status: "published",
      origin: "campaign",
      content: { title: "Published To Keep", body: "Never delete me" },
    });

    const del2 = await request(app)
      .delete(`/api/v1/campaigns/${camp2.id}?deleteDrafts=true`)
      .set("Authorization", `Bearer ${ownerAToken}`)
      .set("X-Workspace-Id", workspaceA.id);
    expect(del2.status).toBe(200);
    expect(del2.body.deletedDraftsCount).toBe(1);
    expect(del2.body.unlinkedCount).toBe(1);

    expect(await postModel.findById(draftPost.id)).toBeNull();
    const publishedAfter = await postModel.findById(publishedPost.id);
    expect(publishedAfter).not.toBeNull();
    expect(publishedAfter.campaignId).toBeNull();
  });
});
