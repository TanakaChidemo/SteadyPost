const mongoose = require("mongoose");
const { setupTestDB, teardownTestDB } = require("./testHelpers");
const userModel = require("../src/models/user.model");
const workspaceModel = require("../src/models/workspace.model");
const postModel = require("../src/models/post.model");
const postMetricsModel = require("../src/models/postMetrics.model");
const predictionRecordModel = require("../src/models/predictionRecord.model");
const BaseLlmAdapter = require("../src/services/llm/BaseLlmAdapter");
const { llmAdapterRegistry } = require("../src/services/llm/llmAdapterRegistry");
const BasePredictionAdapter = require("../src/services/prediction/BasePredictionAdapter");
const {
  DEFAULT_ADAPTER_KEY,
  registerPredictionAdapter,
  resetPredictionAdapters,
} = require("../src/services/prediction/predictionAdapterRegistry");
const performanceFeedbackService = require("../src/services/performanceFeedback.service");
const contentAdaptationService = require("../src/services/contentAdaptation.service");
const predictionService = require("../src/services/prediction/predictionService");

jest.setTimeout(60000);

describe("Feedback Loop Service (#22)", () => {
  let owner, workspace;
  const createdPostIds = [];

  beforeAll(async () => {
    await setupTestDB();
    const ts = Date.now();
    owner = await userModel.create({ email: `fb_svc_${ts}@example.com`, name: "FB Owner" });
    workspace = await workspaceModel.create({ name: "Loop Bakery", ownerId: owner.id });

    const samplePosts = [
      { body: "Fresh sourdough out of the oven! Which loaf is your favorite? #Sourdough #Bakery", likes: 120, comments: 25, shares: 15, clicks: 40, reach: 1200 },
      { body: "Weekend croissant box pre-orders are open now! Tap to reserve yours. #Croissant #Local", likes: 95, comments: 18, shares: 12, clicks: 30, reach: 950 },
      { body: "Meet our head baker every Saturday morning at 9am! #Artisan #Morning", likes: 75, comments: 12, shares: 8, clicks: 20, reach: 800 },
      { body: "Tuesday update.", likes: 4, comments: 0, shares: 0, clicks: 1, reach: 80 },
      { body: "Open today.", likes: 2, comments: 0, shares: 0, clicks: 0, reach: 50 },
    ];

    for (let i = 0; i < samplePosts.length; i += 1) {
      const sp = samplePosts[i];
      const post = await postModel.create({
        workspaceId: workspace.id,
        authorId: owner.id,
        channel: "instagram",
        status: "published",
        publishedAt: new Date(Date.now() - (i + 1) * 86400000),
        content: {
          title: `Post ${i + 1}`,
          body: sp.body,
          hashtags: ["#Bakery"],
          mediaUrls: [],
        },
      });
      createdPostIds.push(post.id);
      await postMetricsModel.create({
        postId: post.id,
        likes: sp.likes,
        comments: sp.comments,
        shares: sp.shares,
        clicks: sp.clicks,
        reach: sp.reach,
        simulated: false,
      });
    }
  });

  afterEach(() => {
    llmAdapterRegistry.resetDefaults();
    resetPredictionAdapters();
  });

  afterAll(async () => {
    if (workspace) {
      await predictionRecordModel.PredictionRecord.deleteMany({ workspaceId: workspace.id });
      await postMetricsModel.PostMetrics.deleteMany({ postId: { $in: createdPostIds } });
      await postModel.Post.deleteMany({ workspaceId: workspace.id });
      await workspaceModel.Workspace.deleteMany({ _id: workspace.id });
      await userModel.User.deleteMany({ _id: owner.id });
    }
    await teardownTestDB();
  });

  it("extracts disjoint top and bottom performers, patterns, and promptSummary", async () => {
    const ctx = await performanceFeedbackService.buildPerformanceContext(workspace.id, {
      topK: 2,
      bottomK: 2,
    });

    expect(ctx.hasData).toBe(true);
    expect(ctx.sampleCount).toBe(5);
    expect(ctx.topPerformers).toHaveLength(2);
    expect(ctx.bottomPerformers).toHaveLength(2);
    expect(ctx.topPerformers[0].actualScore).toBeGreaterThan(ctx.topPerformers[1].actualScore);
    expect(ctx.bottomPerformers[0].actualScore).toBeLessThanOrEqual(ctx.bottomPerformers[1].actualScore);

    const topIds = new Set(ctx.topPerformers.map((p) => p.postId));
    for (const b of ctx.bottomPerformers) {
      expect(topIds.has(b.postId)).toBe(false);
    }

    expect(ctx.patterns.topQuestionRate).toBe(1);
    expect(ctx.promptSummary).toContain("Top-performing posts to emulate");
    expect(ctx.promptSummary).toContain("Underperforming posts to avoid repeating");
  });

  it("passes performanceContext when enabled and omits it for baseline drafts", async () => {
    const capturedPayloads = [];
    class CapturingLlmAdapter extends BaseLlmAdapter {
      constructor() {
        super("mock-capture-llm");
      }
      async generateVariants(params) {
        capturedPayloads.push(params);
        const tag = params.performanceContext ? "[LOOP]" : "[BASE]";
        return {
          provider: "mock-capture-llm",
          model: "mock-v1",
          variants: params.channels.map((ch) => ({
            channel: ch,
            content: { title: `${tag} Title`, body: `${tag} ${params.idea}`, hashtags: ["#Test"] },
          })),
        };
      }
    }
    llmAdapterRegistry.register("mock-capture-llm", new CapturingLlmAdapter());

    const loopRes = await contentAdaptationService.adaptIdeaToChannels({
      idea: "Fresh cinnamon rolls",
      channels: ["instagram"],
      workspaceId: workspace.id,
      llmProvider: "mock-capture-llm",
      usePerformanceFeedback: true,
    });

    const baseRes = await contentAdaptationService.adaptIdeaToChannels({
      idea: "Fresh cinnamon rolls",
      channels: ["instagram"],
      workspaceId: workspace.id,
      llmProvider: "mock-capture-llm",
      usePerformanceFeedback: false,
    });

    expect(loopRes.feedbackApplied).toBe(true);
    expect(loopRes.feedbackSampleCount).toBe(5);
    expect(capturedPayloads[0].performanceContext).toBeTruthy();
    expect(capturedPayloads[0].performanceContext.topPerformers).toHaveLength(3);

    expect(baseRes.feedbackApplied).toBe(false);
    expect(baseRes.feedbackSampleCount).toBe(0);
    expect(capturedPayloads[1].performanceContext).toBeNull();
  });

  it("calibrates prediction scores per modelVersion using rawPredictedScore", async () => {
    // Legacy/other-model record with huge residual should NOT pollute f06-prior-v1
    await predictionRecordModel.create({
      workspaceId: workspace.id,
      postId: createdPostIds[1],
      channel: "instagram",
      modelVersion: "other-model-v9",
      predictedScore: 10,
      actualScore: 500,
      evaluatedAt: new Date(),
    });

    // Record for f06-prior-v1 where calibrated predictedScore was 110,
    // but rawPredictedScore was 50 -> true residual is +60
    await predictionRecordModel.create({
      workspaceId: workspace.id,
      postId: createdPostIds[0],
      channel: "instagram",
      modelVersion: "f06-prior-v1",
      predictedScore: 110,
      rawPredictedScore: 50,
      actualScore: 110,
      evaluatedAt: new Date(),
    });

    class FixedPredAdapter extends BasePredictionAdapter {
      constructor() {
        super("mock-fixed-pred");
      }
      async predictEngagement() {
        return {
          modelVersion: "f06-prior-v1",
          predictedScore: 60,
          normalizedScore: 60,
          baselineScore: 60,
          expectedLiftPct: 0,
          confidence: "medium",
          coldStart: false,
          channel: "instagram",
        };
      }
    }
    registerPredictionAdapter(DEFAULT_ADAPTER_KEY, new FixedPredAdapter());

    const scored = await predictionService.scoreDraft({
      workspaceId: workspace.id,
      draft: { channel: "instagram", body: "Fresh cinnamon rolls every morning!" },
      channel: "instagram",
      persist: false,
    });

    expect(scored.calibration.evaluatedCount).toBe(1);
    expect(scored.calibration.modelVersion).toBe("f06-prior-v1");
    expect(scored.calibration.biasApplied).toBe(10); // 60 * (1 / (1 + 5)) = 10
    expect(scored.rawPredictedScore).toBe(60);
    expect(scored.predictedScore).toBe(70);
  });

  it("builds separate per-channel performance contexts for multi-channel drafts", async () => {
    const twPost = await postModel.create({
      workspaceId: workspace.id,
      authorId: owner.id,
      channel: "twitter",
      status: "published",
      publishedAt: new Date(),
      content: { title: "Tweet", body: "Short crisp tweet! #Crisp", hashtags: ["#Crisp"], mediaUrls: [] },
    });
    createdPostIds.push(twPost.id);
    await postMetricsModel.create({
      postId: twPost.id,
      likes: 15,
      comments: 2,
      shares: 1,
      clicks: 3,
      reach: 120,
      simulated: false,
    });

    const perCh = await performanceFeedbackService.buildPerChannelPerformanceContext(
      workspace.id,
      ["instagram", "twitter"]
    );
    expect(perCh.hasData).toBe(true);
    expect(perCh.byChannel.instagram.topPerformers.every((p) => p.channel === "instagram")).toBe(true);
    expect(perCh.byChannel.twitter.topPerformers.every((p) => p.channel === "twitter")).toBe(true);
    expect(perCh.byChannel.twitter.promptSummary).toContain("twitter engagement benchmark");
  });
});
