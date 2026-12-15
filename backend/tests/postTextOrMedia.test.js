const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const { setupTestDB, teardownTestDB, createToken } = require("./testHelpers");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const userModel = require("../src/models/user.model");
const postModel = require("../src/models/post.model");

jest.setTimeout(60000);

const PHOTO = "https://res.cloudinary.com/demo/image/upload/sample.jpg";

/** A post needs text, a photo or video, or both. */
describe("Posts with text or media", () => {
  let workspace, headers;
  const userIds = [];

  beforeAll(async () => {
    await setupTestDB();
    const owner = await userModel.create({ email: `textmedia_${Date.now()}@example.com`, name: "Rosie" });
    userIds.push(owner.id);
    workspace = await workspaceModel.create({ name: "Rosie's Bakery", ownerId: owner.id });
    await membershipModel.create({ workspaceId: workspace.id, userId: owner.id, role: "owner", status: "active" });
    await userModel.setActiveWorkspace(owner.id, workspace.id);
    headers = {
      Authorization: `Bearer ${createToken({ ...owner, activeWorkspaceId: workspace.id })}`,
      "X-Workspace-Id": workspace.id,
    };
  });

  afterAll(async () => {
    await postModel.Post.deleteMany({ workspaceId: workspace.id });
    await membershipModel.Membership.deleteMany({ workspaceId: workspace.id });
    await workspaceModel.Workspace.deleteMany({ _id: workspace.id });
    await mongoose.connection.collection("users").deleteMany({ _id: { $in: userIds } });
    await teardownTestDB();
  });

  const create = (data) => request(app).post("/api/v1/posts").set(headers).send({ channel: "facebook", ...data });

  it("accepts a photo with no text", async () => {
    const res = await create({ body: "", mediaUrls: [PHOTO] });
    expect(res.status).toBe(201);
    expect(res.body.content).toEqual(expect.objectContaining({ body: "", mediaUrls: [PHOTO] }));
  });

  it("accepts text with no photo", async () => {
    expect((await create({ body: "Fresh bread today" })).status).toBe(201);
  });

  it("refuses a post with neither, saying what's missing", async () => {
    for (const data of [{}, { body: "   " }, { body: "", mediaUrls: [] }]) {
      const res = await create(data);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("Add some text or a photo or video");
    }
  });

  it("refuses an edit that would leave a post with neither", async () => {
    const post = (await create({ body: "Fresh bread today" })).body;
    const res = await request(app).put(`/api/v1/posts/${post.id}`).set(headers).send({ body: "" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Add some text or a photo or video");
  });

  it("lets an edit swap the text for a photo", async () => {
    const post = (await create({ body: "Fresh bread today" })).body;
    const res = await request(app)
      .put(`/api/v1/posts/${post.id}`)
      .set(headers)
      .send({ body: "", mediaUrls: [PHOTO] });
    expect(res.status).toBe(200);
    expect(res.body.content).toEqual(expect.objectContaining({ body: "", mediaUrls: [PHOTO] }));
  });
});
