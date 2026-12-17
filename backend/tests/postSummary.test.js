const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const { setupTestDB, teardownTestDB, createToken } = require("./testHelpers");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const userModel = require("../src/models/user.model");
const postModel = require("../src/models/post.model");

jest.setTimeout(60000);

const DAY_MS = 24 * 60 * 60 * 1000;

/** The dashboard's numbers: post counts by status and the next scheduled posts. */
describe("GET /posts/summary", () => {
  let workspace, otherWorkspace, token;
  const userIds = [];

  const post = (ws, status, extra = {}) =>
    postModel.create({
      workspaceId: ws.id,
      authorId: userIds[0],
      channel: "facebook",
      status,
      content: { title: extra.title || `${status} post`, body: "Fresh bread" },
      ...extra,
    });

  beforeAll(async () => {
    await setupTestDB();
    const owner = await userModel.create({ email: `summary_owner_${Date.now()}@example.com`, name: "Rosie" });
    userIds.push(owner.id);
    workspace = await workspaceModel.create({ name: "Rosie's Bakery", ownerId: owner.id });
    otherWorkspace = await workspaceModel.create({ name: "Other Bakery", ownerId: owner.id });
    await membershipModel.create({ workspaceId: workspace.id, userId: owner.id, role: "owner", status: "active" });
    await userModel.setActiveWorkspace(owner.id, workspace.id);
    token = createToken({ ...owner, activeWorkspaceId: workspace.id });

    const now = Date.now();
    await post(workspace, "draft");
    await post(workspace, "draft");
    await post(workspace, "pending_approval");
    await post(workspace, "published", { publishedAt: new Date(now - 2 * DAY_MS) });
    await post(workspace, "published", { publishedAt: new Date(now - 45 * DAY_MS) });
    await post(workspace, "scheduled", { title: "Later", scheduledAt: new Date(now + 3 * DAY_MS) });
    await post(workspace, "scheduled", { title: "Sooner", scheduledAt: new Date(now + 1 * DAY_MS) });
    // Overdue: still counted as scheduled, but not "up next".
    await post(workspace, "scheduled", { title: "Overdue", scheduledAt: new Date(now - DAY_MS) });
    // Another business's posts never show up.
    await post(otherWorkspace, "draft");
    await post(otherWorkspace, "scheduled", { scheduledAt: new Date(now + DAY_MS) });
  });

  afterAll(async () => {
    const ids = [workspace.id, otherWorkspace.id];
    await postModel.Post.deleteMany({ workspaceId: { $in: ids } });
    await membershipModel.Membership.deleteMany({ workspaceId: { $in: ids } });
    await workspaceModel.Workspace.deleteMany({ _id: { $in: ids } });
    await mongoose.connection.collection("users").deleteMany({ _id: { $in: userIds } });
    await teardownTestDB();
  });

  const get = () =>
    request(app)
      .get("/api/v1/posts/summary")
      .set({ Authorization: `Bearer ${token}`, "X-Workspace-Id": workspace.id });

  it("counts this business's posts by status", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body.counts).toEqual({ draft: 2, pending_approval: 1, published: 2, scheduled: 3 });
  });

  it("counts only posts published in the last 30 days", async () => {
    const res = await get();
    expect(res.body.publishedLast30Days).toBe(1);
  });

  it("lists upcoming scheduled posts soonest first, leaving out overdue ones", async () => {
    const res = await get();
    expect(res.body.upNext.map((p) => p.title)).toEqual(["Sooner", "Later"]);
    expect(res.body.upNext[0]).toEqual(
      expect.objectContaining({ channel: "facebook", body: "Fresh bread", scheduledAt: expect.any(String) })
    );
  });

  it("needs a signed-in user", async () => {
    const res = await request(app).get("/api/v1/posts/summary");
    expect(res.status).toBe(401);
  });
});
