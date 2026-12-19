const request = require("supertest");
const app = require("../src/app");
const userModel = require("../src/models/user.model");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const postModel = require("../src/models/post.model");
const predictionRecordModel = require("../src/models/predictionRecord.model");
const { recordMetrics } = require("../src/services/metricsRecorder");
const BasePredictionAdapter = require("../src/services/prediction/BasePredictionAdapter");
const {
  DEFAULT_ADAPTER_KEY,
  registerPredictionAdapter,
  resetPredictionAdapters,
} = require("../src/services/prediction/predictionAdapterRegistry");
const { predictEngagementLocally } = require("../src/services/prediction/localFallbackPredictor");
const { createToken, setupTestDB, teardownTestDB } = require("./testHelpers");

class FastMockPredictionAdapter extends BasePredictionAdapter {
  constructor(modelVersion = "f06-ridge-v1") {
    super("fast-mock-predictor");
    this.modelVersion = modelVersion;
  }

  async predictEngagement(params) {
    const base = predictEngagementLocally(params);
    return {
      ...base,
      modelVersion: this.modelVersion,
      coldStart: false,
      confidence: "medium",
    };
  }
}

describe("F06 Prediction Routes, Persistence, Reconciliation & Tenant Isolation", () => {
  let ownerA;
  let viewerA;
  let ownerB;
  let wsA;
  let wsB;
  let tokenOwnerA;
  let tokenViewerA;
  let tokenOwnerB;

  beforeAll(async () => {
    await setupTestDB();

    const stamp = Date.now();
    ownerA = await userModel.create({
      email: `f06-owner-a-${stamp}@test.com`,
      name: "Owner A",
      passwordHash: "hash",
    });
    viewerA = await userModel.create({
      email: `f06-viewer-a-${stamp}@test.com`,
      name: "Viewer A",
      passwordHash: "hash",
    });
    ownerB = await userModel.create({
      email: `f06-owner-b-${stamp}@test.com`,
      name: "Owner B",
      passwordHash: "hash",
    });

    wsA = await workspaceModel.create({ name: "Bakery A", slug: `bakery-a-${stamp}`, ownerId: ownerA.id });
    wsB = await workspaceModel.create({ name: "Shop B", slug: `shop-b-${stamp}`, ownerId: ownerB.id });

    await membershipModel.create({ userId: ownerA.id, workspaceId: wsA.id, role: "owner", status: "active" });
    await membershipModel.create({ userId: viewerA.id, workspaceId: wsA.id, role: "viewer", status: "active" });
    await membershipModel.create({ userId: ownerB.id, workspaceId: wsB.id, role: "owner", status: "active" });

    tokenOwnerA = createToken({ id: ownerA.id, email: ownerA.email, activeWorkspaceId: wsA.id });
    tokenViewerA = createToken({ id: viewerA.id, email: viewerA.email, activeWorkspaceId: wsA.id });
    tokenOwnerB = createToken({ id: ownerB.id, email: ownerB.email, activeWorkspaceId: wsB.id });
  });

  beforeEach(() => {
    registerPredictionAdapter(DEFAULT_ADAPTER_KEY, new FastMockPredictionAdapter("f06-ridge-v1"));
  });

  afterEach(async () => {
    resetPredictionAdapters();
    const wsIds = [wsA?.id, wsB?.id].filter(Boolean);
    if (wsIds.length > 0) {
      await predictionRecordModel.PredictionRecord.deleteMany({ workspaceId: { $in: wsIds } });
      await postModel.Post.deleteMany({ workspaceId: { $in: wsIds } });
    }
  });

  afterAll(async () => {
    const userIds = [ownerA?.id, viewerA?.id, ownerB?.id].filter(Boolean);
    const wsIds = [wsA?.id, wsB?.id].filter(Boolean);
    if (userIds.length > 0 || wsIds.length > 0) {
      await Promise.all([
        userIds.length ? userModel.User.deleteMany({ _id: { $in: userIds } }) : Promise.resolve(),
        wsIds.length ? workspaceModel.Workspace.deleteMany({ _id: { $in: wsIds } }) : Promise.resolve(),
        wsIds.length ? membershipModel.Membership.deleteMany({ workspaceId: { $in: wsIds } }) : Promise.resolve(),
      ]);
    }
    await teardownTestDB();
  });

  test("scores a draft post, stores PredictionRecord with modelVersion & featureSnapshot, and reconciles actualScore on metrics arrival", async () => {
    const post = await postModel.create({
      workspaceId: wsA.id,
      authorId: ownerA.id,
      channel: "instagram",
      content: {
        title: "Morning pastries",
        body: "Warm sourdough croissants just came out! Which filling is your favorite? Visit us today #bakery #fresh",
        mediaUrls: ["https://cdn.test/1.jpg", "https://cdn.test/2.jpg"],
      },
      status: "draft",
    });

    const res = await request(app)
      .post(`/api/v1/posts/${post.id}/predict`)
      .set("Authorization", `Bearer ${tokenOwnerA}`)
      .set("X-Workspace-Id", wsA.id)
      .send({ timezone: "UTC" });

    expect(res.status).toBe(200);
    expect(res.body.modelVersion).toBe("f06-ridge-v1");
    expect(res.body.predictionId).toBeTruthy();
    expect(res.body.featureSnapshot).toBeDefined();
    expect(res.body.featureSnapshot.format).toBe("carousel");
    expect(res.body.recommendedFormat).toBeTruthy();
    expect(res.body.recommendedTimeSlots).toHaveLength(3);

    // Record PostMetrics -> should automatically backfill actualScore & evaluationDelta
    await recordMetrics(post.id, {
      likes: 40,
      comments: 10,
      shares: 5,
      clicks: 8,
      reach: 500,
      simulated: false,
    });
    // Expected actualScore = 40*1 + 10*2 + 5*3 + 8*1.5 + round(500*0.05) = 40+20+15+12+25 = 112

    const postDetail = await request(app)
      .get(`/api/v1/posts/${post.id}`)
      .set("Authorization", `Bearer ${tokenOwnerA}`)
      .set("X-Workspace-Id", wsA.id);

    expect(postDetail.status).toBe(200);
    expect(postDetail.body.predictionRecords).toHaveLength(1);
    const saved = postDetail.body.predictionRecords[0];
    expect(saved.modelVersion).toBe("f06-ridge-v1");
    expect(saved.actualScore).toBe(112);
    expect(saved.evaluationDelta).toBeCloseTo(112 - saved.predictedScore, 3);
    expect(saved.evaluatedAt).toBeTruthy();

    // Accuracy endpoint summarizes evaluated records by modelVersion
    const accRes = await request(app)
      .get("/api/v1/predictions/accuracy")
      .set("Authorization", `Bearer ${tokenOwnerA}`)
      .set("X-Workspace-Id", wsA.id);

    expect(accRes.status).toBe(200);
    expect(accRes.body.evaluatedPredictions).toBe(1);
    expect(accRes.body.byModelVersion[0].modelVersion).toBe("f06-ridge-v1");
  });

  test("enforces RBAC (viewers can read history/accuracy but cannot trigger scoring)", async () => {
    const scoreAttempt = await request(app)
      .post("/api/v1/predictions/score")
      .set("Authorization", `Bearer ${tokenViewerA}`)
      .set("X-Workspace-Id", wsA.id)
      .send({ channel: "instagram", body: "Viewer trying to score" });

    expect(scoreAttempt.status).toBe(403);

    const historyRead = await request(app)
      .get("/api/v1/predictions/history")
      .set("Authorization", `Bearer ${tokenViewerA}`)
      .set("X-Workspace-Id", wsA.id);

    expect(historyRead.status).toBe(200);
    expect(Array.isArray(historyRead.body.items)).toBe(true);
  });

  test("enforces strict cross-workspace tenant isolation", async () => {
    const postA = await postModel.create({
      workspaceId: wsA.id,
      authorId: ownerA.id,
      channel: "linkedin",
      content: { body: "Confidential launch copy for Workspace A" },
      status: "draft",
    });

    // Workspace B cannot score Workspace A's post
    const crossScore = await request(app)
      .post(`/api/v1/posts/${postA.id}/predict`)
      .set("Authorization", `Bearer ${tokenOwnerB}`)
      .set("X-Workspace-Id", wsB.id)
      .send({});

    expect(crossScore.status).toBe(404);

    // Score inside Workspace A
    await request(app)
      .post(`/api/v1/posts/${postA.id}/predict`)
      .set("Authorization", `Bearer ${tokenOwnerA}`)
      .set("X-Workspace-Id", wsA.id)
      .send({});

    // Workspace B history must not expose Workspace A's prediction records
    const histB = await request(app)
      .get("/api/v1/predictions/history")
      .set("Authorization", `Bearer ${tokenOwnerB}`)
      .set("X-Workspace-Id", wsB.id);

    expect(histB.status).toBe(200);
    expect(histB.body.items).toHaveLength(0);
  });
});
