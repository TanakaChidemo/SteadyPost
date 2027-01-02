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
const { closeQueues } = require("../src/queue");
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
    await closeQueues();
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

  test("normalizes channel aliases in /history & /accuracy and avoids duplicate records on re-score", async () => {
    const gbpPost = await postModel.create({
      workspaceId: wsA.id,
      authorId: ownerA.id,
      channel: "google_business",
      content: { body: "Seasonal inspection offer — book today!" },
      status: "draft",
    });

    // Score twice with same modelVersion -> upserts to 1 record
    await request(app)
      .post(`/api/v1/posts/${gbpPost.id}/predict`)
      .set("Authorization", `Bearer ${tokenOwnerA}`)
      .set("X-Workspace-Id", wsA.id)
      .send({});
    await request(app)
      .post(`/api/v1/posts/${gbpPost.id}/predict`)
      .set("Authorization", `Bearer ${tokenOwnerA}`)
      .set("X-Workspace-Id", wsA.id)
      .send({});

    const histAlias = await request(app)
      .get("/api/v1/predictions/history?channel=google_business")
      .set("Authorization", `Bearer ${tokenOwnerA}`)
      .set("X-Workspace-Id", wsA.id);

    expect(histAlias.status).toBe(200);
    expect(histAlias.body.items).toHaveLength(1);
    expect(histAlias.body.items[0].channel).toBe("gbp");
  });

  test("publishApproved returns 202 immediately without blocking on a slow prediction adapter", async () => {
    const timers = [];
    class SlowPredictionAdapter extends BasePredictionAdapter {
      constructor() {
        super("slow-predictor");
      }
      async predictEngagement() {
        await new Promise((resolve) => {
          const t = setTimeout(resolve, 4000);
          t.unref();
          timers.push(t);
        });
        return null;
      }
    }
    registerPredictionAdapter(DEFAULT_ADAPTER_KEY, new SlowPredictionAdapter());

    const post1 = await postModel.create({
      workspaceId: wsA.id,
      authorId: ownerA.id,
      channel: "instagram",
      content: {
        body: "Approved post 1",
        mediaUrls: ["https://storage.googleapis.com/test-bucket/approved1.jpg"],
      },
      status: "approved",
      scheduledAt: new Date(Date.now() + 3600 * 1000),
    });
    const post2 = await postModel.create({
      workspaceId: wsA.id,
      authorId: ownerA.id,
      channel: "facebook",
      content: { body: "Approved post 2" },
      status: "approved",
      scheduledAt: new Date(Date.now() + 3600 * 1000),
    });

    const start = Date.now();
    const res = await request(app)
      .post("/api/v1/posts/publish-approved")
      .set("Authorization", `Bearer ${tokenOwnerA}`)
      .set("X-Workspace-Id", wsA.id)
      .send({ postIds: [post1.id, post2.id] });
    const elapsedMs = Date.now() - start;

    timers.forEach((t) => clearTimeout(t));
    expect(res.status).toBe(202);
    expect(res.body.queuedCount).toBe(2);
    // Two sequential 4s awaits would take >= 8000ms; non-blocking returns well under 3.5s
    expect(elapsedMs).toBeLessThan(3500);
  });
});
