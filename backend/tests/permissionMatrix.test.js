const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const { setupTestDB, teardownTestDB, createToken } = require("./testHelpers");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const userModel = require("../src/models/user.model");
const postModel = require("../src/models/post.model");
const campaignModel = require("../src/models/campaign.model");
const ContentDraft = require("../src/models/contentDraft.model");
const socialAccountModel = require("../src/models/socialAccount.model");
const { ROLES, ACTIONS, can } = require("../src/auth/permissions");

jest.setTimeout(60000);

/**
 * F10 (#07) acceptance bar: every role against every action through the real
 * API, aiming for zero forbidden actions allowed. Each request is tagged with
 * the permission it needs; the expected result comes from auth/permissions.js.
 */
describe("Permission matrix", () => {
  let workspace;
  const people = {};
  const userIds = [];

  const newPost = (status = "draft") =>
    postModel.create({
      workspaceId: workspace.id,
      authorId: people.owner.user.id,
      channel: "facebook",
      status,
      content: { title: "Matrix post", body: "Fresh bread" },
    });

  const newCampaign = () =>
    campaignModel.create({
      workspaceId: workspace.id,
      name: "Matrix Campaign",
      goal: "Promote sourdough loaves",
      status: "planning",
      createdBy: people.owner.user.id,
    });

  // [permission, label, (who) => request]. Requests that change a post get a fresh one.
  const REQUESTS = [
    ["workspace.read", "view the business", () => ["get", "/workspaces/current"]],
    ["workspace.manage", "rename the business", () => ["put", "/workspaces/current", { name: "Matrix Bakery" }]],
    ["workspace.manage", "change the notification budget", () => ["put", "/business-profile/notifications", { dailyCap: 5 }]],
    ["members.read", "see the team", () => ["get", "/workspaces/current/members"]],
    ["members.manage", "invite someone", () => ["post", "/workspaces/current/invitations", { email: `inv_${Date.now()}@example.com`, role: "viewer" }]],
    ["profile.update", "edit the business profile", () => ["put", "/business-profile/profile", { offer: "Bread and cakes" }]],
    // An invalid address is refused (422) only after the permission check, so nothing is fetched.
    ["website.connect", "connect a website", () => ["put", "/website/connection", { url: "not a website" }]],
    ["ai.use", "generate posts with AI", () => ["post", "/ai/generate-variants", { idea: "Fresh bread", channels: ["facebook"] }]],
    ["opportunity.respond", "respond to an opportunity", () => ["post", "/opportunities/opp_missing/respond", { action: "skip" }]],
    ["accounts.manage", "connect a social account", () => ["post", "/social-accounts", { platform: "facebook", displayName: "Matrix Page" }]],
    ["accounts.manage", "connect a sandbox account", () => ["post", "/auth/connect-mock", { platform: "instagram" }]],
    ["workspace.read", "read channel setup walkthrough guides", () => ["get", "/channel-setup/guides"]],
    ["workspace.read", "read channel setup progress", () => ["get", "/channel-setup/progress"]],
    ["accounts.manage", "save channel setup progress", () => ["put", "/channel-setup/progress/facebook", { currentStep: 2 }]],
    ["accounts.manage", "re-check channel setup status", () => ["post", "/channel-setup/check/facebook", { pages: [] }]],
    [
      "accounts.manage",
      "disconnect a social account",
      async () => {
        const account = await socialAccountModel.create({
          workspaceId: workspace.id,
          ownerId: people.owner.user.id,
          platform: "facebook",
          externalAccountId: `matrix_${Date.now()}_${Math.random()}`,
          displayName: "Matrix Page",
          linkedBy: people.owner.user.id,
        });
        return ["delete", `/social-accounts/${account.id}`];
      },
    ],
    ["post.read", "list posts", () => ["get", "/posts"]],
    ["post.read", "see the post summary", () => ["get", "/posts/summary"]],
    ["post.write", "create a post", () => ["post", "/posts", { body: "New post", channel: "facebook" }]],
    ["post.write", "edit a post", async () => ["put", `/posts/${(await newPost()).id}`, { body: "Edited" }]],
    ["post.write", "save a Content Studio draft", () => ["post", "/content", { title: "Quick", body: "Fresh bread", platforms: ["facebook"] }]],
    [
      "post.write",
      "edit a Content Studio draft",
      async (who) => {
        const draft = await ContentDraft.create({ ownerId: who.user.id, workspaceId: workspace.id, title: "Quick", body: "Fresh bread", platforms: ["facebook"] });
        return ["put", `/content/${draft._id}`, { body: "Fresher bread" }];
      },
    ],
    ["post.submit", "submit a post for approval", async () => ["post", `/posts/${(await newPost()).id}/submit-approval`]],
    ["post.review", "approve a post", async () => ["post", `/posts/${(await newPost("pending_approval")).id}/approve`]],
    ["post.review", "request changes", async () => ["post", `/posts/${(await newPost("pending_approval")).id}/request-changes`, { comment: "Shorter please" }]],
    ["post.review", "reject a post", async () => ["post", `/posts/${(await newPost("pending_approval")).id}/reject`]],
    ["post.publish", "publish a post", async () => ["post", `/posts/${(await newPost("approved")).id}/publish-now`]],
    ["post.publish", "publish all approved posts", async () => ["post", "/posts/publish-approved", { postIds: [(await newPost("approved")).id] }]],
    [
      "post.publish",
      "publish from the Content Studio",
      async (who) => {
        const draft = await ContentDraft.create({ ownerId: who.user.id, title: "Quick", body: "Fresh bread", platforms: ["facebook"] });
        return ["post", "/publish/now", { contentDraftId: draft._id, platform: "facebook" }];
      },
    ],
    ["post.delete", "delete a post", async () => ["delete", `/posts/${(await newPost()).id}`]],
    ["campaign.read", "list campaigns", () => ["get", "/campaigns"]],
    ["campaign.write", "create a campaign", () => ["post", "/campaigns", { name: "Spring Launch", goal: "Promote fresh pastries" }]],
    ["campaign.write", "edit a campaign", async () => ["put", `/campaigns/${(await newCampaign()).id}`, { status: "active" }]],
    ["campaign.delete", "delete a campaign", async () => ["delete", `/campaigns/${(await newCampaign()).id}`]],
  ];

  beforeAll(async () => {
    await setupTestDB();
    for (const role of ROLES) {
      const user = await userModel.create({ email: `matrix_${role}_${Date.now()}@example.com`, name: `Matrix ${role}` });
      userIds.push(user.id);
      people[role] = { user };
    }
    workspace = await workspaceModel.create({ name: "Matrix Bakery", ownerId: people.owner.user.id });
    for (const role of ROLES) {
      const { user } = people[role];
      await membershipModel.create({ workspaceId: workspace.id, userId: user.id, role, status: "active" });
      await userModel.setActiveWorkspace(user.id, workspace.id);
      people[role].token = createToken({ ...user, activeWorkspaceId: workspace.id });
    }
  });

  afterAll(async () => {
    const db = mongoose.connection;
    await postModel.Post.deleteMany({ workspaceId: workspace.id });
    await campaignModel.Campaign.deleteMany({ workspaceId: workspace.id });
    await db.collection("approvalevents").deleteMany({ workspaceId: workspace.id });
    await membershipModel.Membership.deleteMany({ workspaceId: workspace.id });
    await db.collection("businessprofiles").deleteMany({ workspaceId: workspace.id });
    await db.collection("notificationsettings").deleteMany({ workspaceId: workspace.id });
    await db.collection("contentdrafts").deleteMany({ ownerId: { $in: userIds } });
    await db.collection("socialaccounts").deleteMany({ workspaceId: workspace.id });
    await db.collection("channelsetupprogresses").deleteMany({ workspaceId: workspace.id });
    await db.collection("scheduledposts").deleteMany({ ownerId: { $in: userIds } });
    await workspaceModel.Workspace.deleteMany({ _id: workspace.id });
    await db.collection("users").deleteMany({ _id: { $in: userIds } });
    await teardownTestDB();
  });

  it("has a request for every permission", () => {
    expect(new Set(REQUESTS.map(([permission]) => permission))).toEqual(new Set(ACTIONS));
  });

  const cases = REQUESTS.flatMap(([permission, label, build]) =>
    ROLES.map((role) => [role, can(role, permission) ? "can" : "can't", label, permission, build])
  );

  it.each(cases)("%s %s %s (%s)", async (role, verdict, _label, _permission, build) => {
    const who = people[role];
    const [method, path, body] = await build(who);
    let req = request(app)[method](`/api/v1${path}`)
      .set("Authorization", `Bearer ${who.token}`)
      .set("X-Workspace-Id", workspace.id);
    if (body) req = req.send(body);
    const res = await req;

    if (verdict === "can") {
      expect(res.status).not.toBe(403);
      expect(res.status).toBeLessThan(500);
    } else {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("FORBIDDEN");
    }
  });

  describe("the auto-publish exception (#25)", () => {
    it("allows an Editor to publish from an already-approved campaign with allowEditorAutoPublish, and blocks all other cases", async () => {
      const editorToken = people.editor.token;
      const viewerToken = people.viewer.token;
      const ownerToken = people.owner.token;

      // 1. Unapproved campaign cannot enable auto-publish
      const unapprovedCamp = await campaignModel.create({
        workspaceId: workspace.id,
        name: "Unapproved Campaign",
        goal: "Test",
        status: "planning",
        createdBy: people.owner.user.id,
      });
      const toggleFail = await request(app)
        .post(`/api/v1/campaigns/${unapprovedCamp.id}/auto-publish`)
        .set("Authorization", `Bearer ${ownerToken}`)
        .set("X-Workspace-Id", workspace.id)
        .send({ allowEditorAutoPublish: true });
      expect(toggleFail.status).toBe(409);

      // 2. Editor cannot toggle auto-publish
      const editorToggle = await request(app)
        .post(`/api/v1/campaigns/${unapprovedCamp.id}/auto-publish`)
        .set("Authorization", `Bearer ${editorToken}`)
        .set("X-Workspace-Id", workspace.id)
        .send({ allowEditorAutoPublish: true });
      expect(editorToggle.status).toBe(403);

      // 3. Approved campaign with allowEditorAutoPublish=false still blocks Editor
      const approvedCamp = await campaignModel.create({
        workspaceId: workspace.id,
        name: "Approved Campaign",
        goal: "Test",
        status: "active",
        approvedAt: new Date(),
        approvedBy: people.owner.user.id,
        allowEditorAutoPublish: false,
        createdBy: people.owner.user.id,
      });
      const campPost = await postModel.create({
        workspaceId: workspace.id,
        campaignId: approvedCamp.id,
        authorId: people.editor.user.id,
        channel: "facebook",
        status: "approved",
        content: { title: "Camp Post", body: "Ready to go" },
      });
      const blockedBeforeToggle = await request(app)
        .post(`/api/v1/posts/${campPost.id}/publish-now`)
        .set("Authorization", `Bearer ${editorToken}`)
        .set("X-Workspace-Id", workspace.id)
        .send({});
      expect(blockedBeforeToggle.status).toBe(403);

      // 4. Owner enables allowEditorAutoPublish -> Editor can publish approved post from that campaign
      const toggleOk = await request(app)
        .post(`/api/v1/campaigns/${approvedCamp.id}/auto-publish`)
        .set("Authorization", `Bearer ${ownerToken}`)
        .set("X-Workspace-Id", workspace.id)
        .send({ allowEditorAutoPublish: true });
      expect(toggleOk.status).toBe(200);
      expect(toggleOk.body.campaign.allowEditorAutoPublish).toBe(true);

      const editorPublish = await request(app)
        .post(`/api/v1/posts/${campPost.id}/publish-now`)
        .set("Authorization", `Bearer ${editorToken}`)
        .set("X-Workspace-Id", workspace.id)
        .send({});
      expect(editorPublish.status).not.toBe(403);
      expect(editorPublish.status).toBeLessThan(500);

      // 5. Viewer is still blocked even when allowEditorAutoPublish=true
      const campPost2 = await postModel.create({
        workspaceId: workspace.id,
        campaignId: approvedCamp.id,
        authorId: people.editor.user.id,
        channel: "facebook",
        status: "approved",
        content: { title: "Camp Post 2", body: "Ready 2" },
      });
      const viewerPublish = await request(app)
        .post(`/api/v1/posts/${campPost2.id}/publish-now`)
        .set("Authorization", `Bearer ${viewerToken}`)
        .set("X-Workspace-Id", workspace.id)
        .send({});
      expect(viewerPublish.status).toBe(403);

      // 6. Editor still cannot publish a non-campaign post or a draft campaign post
      const standaloneApproved = await newPost("approved");
      const standaloneRes = await request(app)
        .post(`/api/v1/posts/${standaloneApproved.id}/publish-now`)
        .set("Authorization", `Bearer ${editorToken}`)
        .set("X-Workspace-Id", workspace.id)
        .send({});
      expect(standaloneRes.status).toBe(403);

      const campDraft = await postModel.create({
        workspaceId: workspace.id,
        campaignId: approvedCamp.id,
        authorId: people.editor.user.id,
        channel: "facebook",
        status: "draft",
        content: { title: "Draft Camp Post", body: "Not approved yet" },
      });
      const draftRes = await request(app)
        .post(`/api/v1/posts/${campDraft.id}/publish-now`)
        .set("Authorization", `Bearer ${editorToken}`)
        .set("X-Workspace-Id", workspace.id)
        .send({});
      expect(draftRes.status).toBe(403);

      // 7. Batch publish-approved works for Editor when scoped to the approved auto-publish campaign
      const batchRes = await request(app)
        .post("/api/v1/posts/publish-approved")
        .set("Authorization", `Bearer ${editorToken}`)
        .set("X-Workspace-Id", workspace.id)
        .send({ campaignId: approvedCamp.id, postIds: [campPost2.id] });
      expect(batchRes.status).toBe(202);
      expect(batchRes.body.queuedCount).toBe(1);
    });
  });
});
