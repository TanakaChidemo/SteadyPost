const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const { setupTestDB, teardownTestDB, createToken } = require("./testHelpers");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const userModel = require("../src/models/user.model");
const socialAccountModel = require("../src/models/socialAccount.model");

jest.setTimeout(30000);

/** The business menu shows each business's connected platforms. */
describe("GET /workspaces connectedAccounts", () => {
  let owner, token, bakery, barbers;

  const connect = (ws, platform, displayName) =>
    socialAccountModel.create({
      workspaceId: ws.id,
      ownerId: owner.id,
      platform,
      externalAccountId: `list_${platform}_${Date.now()}_${Math.random()}`,
      displayName,
      linkedBy: owner.id,
    });

  beforeAll(async () => {
    await setupTestDB();
    owner = await userModel.create({ email: `wslist_${Date.now()}@example.com`, name: "Rosie" });
    bakery = await workspaceModel.create({ name: "Rosie's Bakery", ownerId: owner.id });
    barbers = await workspaceModel.create({ name: "Rosie's Barbers", ownerId: owner.id });
    for (const ws of [bakery, barbers]) {
      await membershipModel.create({ workspaceId: ws.id, userId: owner.id, role: "owner", status: "active" });
    }
    await userModel.setActiveWorkspace(owner.id, bakery.id);
    token = createToken({ ...owner, activeWorkspaceId: bakery.id });

    await connect(bakery, "instagram", "@rosiesbakes");
    await connect(bakery, "facebook", "Rosie's Bakery Town");
    await connect(bakery, "facebook", "Rosie's Bakery City");
  });

  afterAll(async () => {
    const ids = [bakery.id, barbers.id];
    await socialAccountModel.SocialAccount.deleteMany({ workspaceId: { $in: ids } });
    await membershipModel.Membership.deleteMany({ workspaceId: { $in: ids } });
    await workspaceModel.Workspace.deleteMany({ _id: { $in: ids } });
    await mongoose.connection.collection("users").deleteMany({ _id: owner.id });
    await teardownTestDB();
  });

  it("lists each business's connected pages by platform, and none for a business without any", async () => {
    const res = await request(app)
      .get("/api/v1/workspaces")
      .set({ Authorization: `Bearer ${token}`, "X-Workspace-Id": bakery.id });
    expect(res.status).toBe(200);
    const byId = new Map(res.body.items.map((ws) => [ws.id || ws._id, ws]));
    expect(byId.get(bakery.id).connectedAccounts).toEqual([
      { platform: "facebook", displayName: "Rosie's Bakery City" },
      { platform: "facebook", displayName: "Rosie's Bakery Town" },
      { platform: "instagram", displayName: "@rosiesbakes" },
    ]);
    expect(byId.get(barbers.id).connectedAccounts).toEqual([]);
  });

  it("returns no logo until one is set", async () => {
    const res = await request(app)
      .get("/api/v1/workspaces")
      .set({ Authorization: `Bearer ${token}`, "X-Workspace-Id": bakery.id });
    const bakeryItem = res.body.items.find((ws) => (ws.id || ws._id) === bakery.id);
    expect(bakeryItem.logoUrl).toBeNull();
  });
});
