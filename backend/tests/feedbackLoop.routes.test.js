const request = require("supertest");
const app = require("../src/app");
const { setupTestDB, teardownTestDB, createToken } = require("./testHelpers");
const userModel = require("../src/models/user.model");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const postModel = require("../src/models/post.model");
const postMetricsModel = require("../src/models/postMetrics.model");
const feedbackComparisonModel = require("../src/models/feedbackComparison.model");
const BaseLlmAdapter = require("../src/services/llm/BaseLlmAdapter");
const { llmAdapterRegistry } = require("../src/services/llm/llmAdapterRegistry");

class FastCompareAdapter extends BaseLlmAdapter {
  constructor() {
    super("test-compare-llm");
  }
  async generateVariants(params) {
    const isLoop = Boolean(params.performanceContext?.hasData);
    return {
      provider: "test-compare-llm",
      model: "mock-v1",
      variants: params.channels.map((ch) => ({
        channel: ch,
        content: {
          title: isLoop ? "Loop Title" : "Base Title",
          body: isLoop
            ? `✨ ${params.idea} — Which flavor are you trying first? Drop a comment! #LocalFavorite`
            : `${params.idea}.`,
          hashtags: isLoop ? ["#LocalFavorite", "#Fresh"] : [],
        },
      })),
    };
  }
  async evaluateTone() {
    return null;
  }
}

jest.setTimeout(60000);

describe("Feedback Loop & Blind Comparison API (#22)", () => {
  let ownerA, editorA, viewerA, ownerB, workspaceA, workspaceB;
  let ownerAToken, editorAToken, viewerAToken, ownerBToken;
  let publishedPostIds = [];

  beforeAll(async () => {
    llmAdapterRegistry.register("test-compare-llm", new FastCompareAdapter());
    llmAdapterRegistry.setDefault("test-compare-llm");
    await setupTestDB();
    const ts = Date.now();

    ownerA = await userModel.create({ email: `f22_owner_a_${ts}@example.com`, name: "Owner A" });
    editorA = await userModel.create({ email: `f22_editor_a_${ts}@example.com`, name: "Editor A" });
    viewerA = await userModel.create({ email: `f22_viewer_a_${ts}@example.com`, name: "Viewer A" });
    ownerB = await userModel.create({ email: `f22_owner_b_${ts}@example.com`, name: "Owner B" });

    workspaceA = await workspaceModel.create({ name: "Harbor Cafe", ownerId: ownerA.id });
    workspaceB = await workspaceModel.create({ name: "Other Shop", ownerId: ownerB.id });

    await membershipModel.create({ workspaceId: workspaceA.id, userId: ownerA.id, role: "owner", status: "active" });
    await membershipModel.create({ workspaceId: workspaceA.id, userId: editorA.id, role: "editor", status: "active" });
    await membershipModel.create({ workspaceId: workspaceA.id, userId: viewerA.id, role: "viewer", status: "active" });
    await membershipModel.create({ workspaceId: workspaceB.id, userId: ownerB.id, role: "owner", status: "active" });

    const p1 = await postModel.create({
      workspaceId: workspaceA.id,
      authorId: ownerA.id,
      channel: "instagram",
      status: "published",
      publishedAt: new Date(Date.now() - 2 * 86400000),
      content: { title: "Top Post", body: "Weekend pour-over flight! Which roast is your favorite?", hashtags: ["#Coffee"] },
    });
    const p2 = await postModel.create({
      workspaceId: workspaceA.id,
      authorId: ownerA.id,
      channel: "instagram",
      status: "published",
      publishedAt: new Date(Date.now() - 1 * 86400000),
      content: { title: "Low Post", body: "Coffee today.", hashtags: [] },
    });
    publishedPostIds = [p1.id, p2.id];

    await postMetricsModel.create({ postId: p1.id, likes: 80, comments: 15, shares: 5, clicks: 20, reach: 600 });
    await postMetricsModel.create({ postId: p2.id, likes: 3, comments: 0, shares: 0, clicks: 1, reach: 40 });

    ownerAToken = createToken({ ...ownerA, activeWorkspaceId: workspaceA.id });
    editorAToken = createToken({ ...editorA, activeWorkspaceId: workspaceA.id });
    viewerAToken = createToken({ ...viewerA, activeWorkspaceId: workspaceA.id });
    ownerBToken = createToken({ ...ownerB, activeWorkspaceId: workspaceB.id });
  });

  afterAll(async () => {
    llmAdapterRegistry.resetDefaults();
    if (workspaceA && workspaceB) {
      const wsIds = [workspaceA.id, workspaceB.id];
      await feedbackComparisonModel.FeedbackComparison.deleteMany({ workspaceId: { $in: wsIds } });
      await postMetricsModel.PostMetrics.deleteMany({ postId: { $in: publishedPostIds } });
      await postModel.Post.deleteMany({ workspaceId: { $in: wsIds } });
      await membershipModel.Membership.deleteMany({ workspaceId: { $in: wsIds } });
      await workspaceModel.Workspace.deleteMany({ _id: { $in: wsIds } });
      await userModel.User.deleteMany({ _id: { $in: [ownerA.id, editorA.id, viewerA.id, ownerB.id] } });
    }
    await teardownTestDB();
  });

  it("returns workspace feedback summary with top & bottom performers", async () => {
    const res = await request(app)
      .get("/api/v1/feedback/summary")
      .set("Authorization", `Bearer ${viewerAToken}`);

    expect(res.status).toBe(200);
    expect(res.body.performanceContext.hasData).toBe(true);
    expect(res.body.performanceContext.topPerformers[0].postId).toBe(publishedPostIds[0]);
    expect(res.body.performanceContext.bottomPerformers[0].postId).toBe(publishedPostIds[1]);
    expect(res.body.calibration).toBeDefined();
    expect(res.body.evaluationStats).toBeDefined();
  });

  it("creates a blind A/B comparison, blocks viewers, and reveals strategy + live comparison on vote", async () => {
    const viewerRes = await request(app)
      .post("/api/v1/feedback/compare")
      .set("Authorization", `Bearer ${viewerAToken}`)
      .send({ topic: "Iced matcha special", channel: "instagram" });
    expect(viewerRes.status).toBe(403);

    const compareRes = await request(app)
      .post("/api/v1/feedback/compare")
      .set("Authorization", `Bearer ${editorAToken}`)
      .send({ topic: "Iced matcha special", channel: "instagram" });

    expect(compareRes.status).toBe(201);
    const comp = compareRes.body.comparison;
    expect(comp.revealed).toBe(false);
    expect(comp.blindMapping).toBeUndefined();
    expect(comp.winnerStrategy).toBeUndefined();
    expect(comp.draftA.body).toBeTruthy();
    expect(comp.draftB.body).toBeTruthy();
    // Blindness: predictedScore, normalizedScore, modelVersion, provider must be hidden pre-vote
    expect(comp.draftA.predictedScore).toBeUndefined();
    expect(comp.draftA.provider).toBeUndefined();
    expect(comp.draftA.modelVersion).toBeUndefined();
    expect(comp.draftB.predictedScore).toBeUndefined();

    // Cross-tenant isolation check
    const crossVote = await request(app)
      .post(`/api/v1/feedback/compare/${comp.id}/vote`)
      .set("Authorization", `Bearer ${ownerBToken}`)
      .send({ winner: "A" });
    expect(crossVote.status).toBe(404);

    // Vote for whichever side has the loop-informed copy
    const stored = await feedbackComparisonModel.findByIdForWorkspace(comp.id, workspaceA.id);
    const loopSide = stored.blindMapping.A === "loop_informed" ? "A" : "B";

    const voteRes = await request(app)
      .post(`/api/v1/feedback/compare/${comp.id}/vote`)
      .set("Authorization", `Bearer ${ownerAToken}`)
      .send({
        winner: loopSide,
        linkedBaselinePostId: publishedPostIds[1],
        linkedLoopPostId: publishedPostIds[0],
      });

    expect(voteRes.status).toBe(200);
    expect(voteRes.body.comparison.revealed).toBe(true);
    expect(voteRes.body.comparison.winnerStrategy).toBe("loop_informed");
    expect(typeof voteRes.body.comparison.draftA.predictedScore).toBe("number");
    expect(voteRes.body.evaluationStats.loopWins).toBe(1);
    expect(voteRes.body.evaluationStats.loopWinRatePct).toBe(100);
    expect(voteRes.body.evaluationStats.liveComparison.pairsEvaluated).toBe(1);
    expect(voteRes.body.evaluationStats.liveComparison.avgLoopActual).toBeGreaterThan(
      voteRes.body.evaluationStats.liveComparison.avgBaselineActual
    );

    // Duplicate vote after reveal is rejected with 409
    const secondVote = await request(app)
      .post(`/api/v1/feedback/compare/${comp.id}/vote`)
      .set("Authorization", `Bearer ${ownerAToken}`)
      .send({ winner: loopSide === "A" ? "B" : "A" });
    expect(secondVote.status).toBe(409);
  });

  it("rejects compare when workspace has no published posts with metrics yet", async () => {
    const emptyRes = await request(app)
      .post("/api/v1/feedback/compare")
      .set("Authorization", `Bearer ${ownerBToken}`)
      .send({ topic: "Fresh espresso", channel: "instagram" });
    expect(emptyRes.status).toBe(400);
    expect(emptyRes.body.error).toMatch(/not enough published posts/i);
  });
});
