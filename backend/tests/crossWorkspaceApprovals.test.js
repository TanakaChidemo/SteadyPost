const request = require("supertest");
const app = require("../src/app");
const { setupTestDB, teardownTestDB, createToken } = require("./testHelpers");
const userModel = require("../src/models/user.model");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const postModel = require("../src/models/post.model");

jest.setTimeout(60000);

describe("Cross-Workspace Pending Approvals API (#25)", () => {
  let multiOwner, editorOnly, ws1, ws2, ws3;
  let ownerToken, editorToken;
  let p1, p2, p3;

  beforeAll(async () => {
    await setupTestDB();
    const ts = Date.now();
    multiOwner = await userModel.create({ email: `cw_owner_${ts}@example.com`, name: "Multi Owner" });
    editorOnly = await userModel.create({ email: `cw_editor_${ts}@example.com`, name: "Editor Only" });

    ws1 = await workspaceModel.create({ name: "Bakery One", ownerId: multiOwner.id });
    ws2 = await workspaceModel.create({ name: "Cafe Two", ownerId: multiOwner.id });
    ws3 = await workspaceModel.create({ name: "Other Studio", ownerId: editorOnly.id });

    await membershipModel.create({ workspaceId: ws1.id, userId: multiOwner.id, role: "owner", status: "active" });
    await membershipModel.create({ workspaceId: ws2.id, userId: multiOwner.id, role: "owner", status: "active" });
    // multiOwner is only an editor in ws3 -> ws3's pending posts must NOT appear
    await membershipModel.create({ workspaceId: ws3.id, userId: multiOwner.id, role: "editor", status: "active" });
    await membershipModel.create({ workspaceId: ws3.id, userId: editorOnly.id, role: "owner", status: "active" });
    await membershipModel.create({ workspaceId: ws1.id, userId: editorOnly.id, role: "editor", status: "active" });

    p1 = await postModel.create({
      workspaceId: ws1.id,
      authorId: editorOnly.id,
      channel: "instagram",
      status: "pending_approval",
      content: { title: "WS1 Pending", body: "Croissants ready" },
    });
    p2 = await postModel.create({
      workspaceId: ws2.id,
      authorId: multiOwner.id,
      channel: "facebook",
      status: "pending_approval",
      content: { title: "WS2 Pending", body: "Latte art" },
    });
    p3 = await postModel.create({
      workspaceId: ws3.id,
      authorId: editorOnly.id,
      channel: "twitter",
      status: "pending_approval",
      content: { title: "WS3 Pending", body: "Should stay hidden from non-owner" },
    });

    ownerToken = createToken({ ...multiOwner, activeWorkspaceId: ws1.id });
    editorToken = createToken({ ...editorOnly, activeWorkspaceId: ws1.id });
  });

  afterAll(async () => {
    const wsIds = [ws1?.id, ws2?.id, ws3?.id].filter(Boolean);
    if (wsIds.length) {
      await postModel.Post.deleteMany({ workspaceId: { $in: wsIds } });
      await membershipModel.Membership.deleteMany({ workspaceId: { $in: wsIds } });
      await workspaceModel.Workspace.deleteMany({ _id: { $in: wsIds } });
    }
    const uIds = [multiOwner?.id, editorOnly?.id].filter(Boolean);
    if (uIds.length) {
      await userModel.User.deleteMany({ _id: { $in: uIds } });
    }
    await teardownTestDB();
  });

  it("lists pending_approval posts across all workspaces where user is Owner and excludes non-owned workspaces", async () => {
    const res = await request(app)
      .get("/api/v1/approvals/pending")
      .set("Authorization", `Bearer ${ownerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.workspaceCount).toBe(2);
    const ids = res.body.items.map((i) => i.id);
    expect(ids).toContain(p1.id);
    expect(ids).toContain(p2.id);
    expect(ids).not.toContain(p3.id);
    expect(res.body.items.find((i) => i.id === p1.id).workspaceName).toBe("Bakery One");
    expect(res.body.items.find((i) => i.id === p2.id).workspaceName).toBe("Cafe Two");
  });

  it("lets an Owner approve a pending post from any owned workspace and blocks non-owners", async () => {
    // editorOnly is editor in ws1, so cannot approve p1
    const forbiddenRes = await request(app)
      .post(`/api/v1/approvals/pending/${p1.id}/action`)
      .set("Authorization", `Bearer ${editorToken}`)
      .send({ action: "approve" });
    expect(forbiddenRes.status).toBe(403);

    // multiOwner has activeWorkspaceId=ws1, yet can approve p2 in ws2 directly
    const approveRes = await request(app)
      .post(`/api/v1/approvals/pending/${p2.id}/action`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ action: "approve", comment: "Looks great" });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.post.status).toBe("approved");

    // p2 is no longer in pending list
    const afterList = await request(app)
      .get("/api/v1/approvals/pending")
      .set("Authorization", `Bearer ${ownerToken}`);
    expect(afterList.body.items.map((i) => i.id)).not.toContain(p2.id);
  });
});
