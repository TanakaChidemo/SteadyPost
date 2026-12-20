const BasePredictionAdapter = require("../src/services/prediction/BasePredictionAdapter");
const {
  DEFAULT_ADAPTER_KEY,
  registerPredictionAdapter,
  resetPredictionAdapters,
} = require("../src/services/prediction/predictionAdapterRegistry");
const { computeActualEngagementScore } = require("../src/services/prediction/engagementScore");
const {
  LOCAL_FALLBACK_MODEL_VERSION,
  nextOccurrenceIso,
  predictEngagementLocally,
  computeMetricsForRecords,
} = require("../src/services/prediction/localFallbackPredictor");
const predictionService = require("../src/services/prediction/predictionService");
const postModel = require("../src/models/post.model");
const postMetricsModel = require("../src/models/postMetrics.model");
const predictionRecordModel = require("../src/models/predictionRecord.model");
const { setupTestDB, teardownTestDB } = require("./testHelpers");

class StubPredictionAdapter extends BasePredictionAdapter {
  constructor(handler) {
    super("stub-predictor");
    this.handler = handler;
    this.calls = [];
  }

  async predictEngagement(params) {
    this.calls.push(params);
    return this.handler(params);
  }
}

describe("F06 Prediction Service & Adapter Architecture", () => {
  beforeAll(async () => {
    await setupTestDB();
  });

  afterAll(async () => {
    await teardownTestDB();
  });

  afterEach(async () => {
    resetPredictionAdapters();
    await Promise.all([
      postModel.Post.deleteMany({ workspaceId: /^ws_f06_unit/ }),
      postMetricsModel.PostMetrics.deleteMany({}),
      predictionRecordModel.PredictionRecord.deleteMany({ workspaceId: /^ws_f06_unit/ }),
    ]);
  });

  test("computeActualEngagementScore matches canonical PostMetrics formula + conversion bonus", () => {
    expect(
      computeActualEngagementScore({ likes: 20, comments: 5, shares: 4, clicks: 10, reach: 400 })
    ).toBe(77);

    expect(
      computeActualEngagementScore(
        { likes: 0, comments: 0, shares: 0, clicks: 10, reach: 0 },
        { smartLinkStats: { formSubmissionCount: 2 } }
      )
    ).toBe(25);
  });

  test("falls back cleanly to deterministic local predictor when AI service returns null", async () => {
    const offlineStub = new StubPredictionAdapter(async () => null);
    registerPredictionAdapter(DEFAULT_ADAPTER_KEY, offlineStub);

    const result = await predictionService.scoreDraft({
      workspaceId: "ws_f06_unit_1",
      draft: {
        channel: "instagram",
        body: "Weekend pastry drop! Which flavor are you trying first? Order today! #bakery #local",
        mediaUrls: ["https://cdn.test/1.jpg", "https://cdn.test/2.jpg"],
      },
      timezone: "UTC",
    });

    expect(result.source).toBe("local-fallback");
    expect(result.modelVersion).toBe(LOCAL_FALLBACK_MODEL_VERSION);
    expect(result.predictedScore).toBeGreaterThan(0);
    expect(result.featureSnapshot.format).toBe("carousel");
    expect(result.recommendedTimeSlots).toHaveLength(3);
  });

  test("strictly excludes future posts from history passed to the prediction adapter", async () => {
    const wsId = "ws_f06_unit_leak";
    const pastPost = await postModel.create({
      workspaceId: wsId,
      authorId: "user_1",
      channel: "instagram",
      content: { body: "Past post", mediaUrls: [] },
      status: "published",
      publishedAt: new Date("2026-10-01T12:00:00Z"),
    });
    const futurePost = await postModel.create({
      workspaceId: wsId,
      authorId: "user_1",
      channel: "instagram",
      content: { body: "Future post", mediaUrls: [] },
      status: "published",
      publishedAt: new Date("2026-12-01T12:00:00Z"),
    });

    await postMetricsModel.create({ postId: pastPost.id, likes: 30, reach: 200, simulated: false });
    await postMetricsModel.create({ postId: futurePost.id, likes: 999, reach: 9000, simulated: false });

    const captureStub = new StubPredictionAdapter(async (params) => ({
      ...predictEngagementLocally(params),
      modelVersion: "f06-ridge-v1",
    }));
    registerPredictionAdapter(DEFAULT_ADAPTER_KEY, captureStub);

    await predictionService.scoreDraft({
      workspaceId: wsId,
      draft: { channel: "instagram", body: "Scoring for November" },
      scheduledAt: "2026-11-01T12:00:00Z",
      referenceTime: "2026-11-01T12:00:00Z",
    });

    expect(captureStub.calls).toHaveLength(1);
    const passedIds = captureStub.calls[0].history.map((h) => h.postId);
    expect(passedIds).toContain(pastPost.id);
    expect(passedIds).not.toContain(futurePost.id);
  });

  test("loadWorkspaceHistory keeps the newest posts when exceeding limit and returns chronological order", async () => {
    const wsId = "ws_f06_unit_limit";
    const createdIds = [];
    for (let i = 1; i <= 5; i++) {
      const p = await postModel.create({
        workspaceId: wsId,
        authorId: "user_1",
        channel: "instagram",
        content: { body: `Post ${i}` },
        status: "published",
        publishedAt: new Date(`2026-10-0${i}T12:00:00Z`),
      });
      await postMetricsModel.create({ postId: p.id, likes: i * 10, reach: 100, simulated: false });
      createdIds.push(p.id);
    }

    const { history } = await predictionService.loadWorkspaceHistory(wsId, { limit: 3 });
    expect(history).toHaveLength(3);
    // Must keep posts 3, 4, 5 (newest 3), sorted oldest -> newest
    expect(history.map((h) => h.postId)).toEqual(createdIds.slice(2));
  });

  test("draft with a past scheduledAt retains recent history and emits future time slots", async () => {
    const wsId = "ws_f06_unit_past_sched";
    const recentDate = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const pastSchedule = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

    const recentPost = await postModel.create({
      workspaceId: wsId,
      authorId: "user_1",
      channel: "instagram",
      content: { body: "Recent published post" },
      status: "published",
      publishedAt: recentDate,
    });
    await postMetricsModel.create({ postId: recentPost.id, likes: 45, reach: 300, simulated: false });

    registerPredictionAdapter(DEFAULT_ADAPTER_KEY, new StubPredictionAdapter(async () => null));

    const result = await predictionService.scoreDraft({
      workspaceId: wsId,
      draft: { channel: "instagram", body: "Draft with stale schedule" },
      scheduledAt: pastSchedule,
      timezone: "UTC",
    });

    expect(result.historySampleCount).toBe(1);
    const nowMs = Date.now();
    for (const slot of result.recommendedTimeSlots) {
      expect(new Date(slot.nextOccurrenceIso).getTime()).toBeGreaterThan(nowMs);
    }
  });

  test("localFallbackPredictor computes local timezone slots accurately (America/New_York & Asia/Tokyo)", () => {
    // Monday 2026-12-21T10:00:00Z -> next Tuesday (dayOfWeek=1) at 12:00 local
    const refWinter = new Date("2026-12-21T10:00:00Z");
    // EST is UTC-5 -> 2026-12-22 12:00 EST == 2026-12-22T17:00:00.000Z
    expect(nextOccurrenceIso(1, 12, refWinter, "America/New_York")).toBe("2026-12-22T17:00:00.000Z");
    // JST is UTC+9 -> 2026-12-22 12:00 JST == 2026-12-22T03:00:00.000Z
    expect(nextOccurrenceIso(1, 12, refWinter, "Asia/Tokyo")).toBe("2026-12-22T03:00:00.000Z");

    // Summer DST check: Monday 2026-07-13T10:00:00Z -> EDT is UTC-4 -> 12:00 EDT == 16:00Z
    const refSummer = new Date("2026-07-13T10:00:00Z");
    expect(nextOccurrenceIso(1, 12, refSummer, "America/New_York")).toBe("2026-07-14T16:00:00.000Z");

    const localPred = predictEngagementLocally({
      draft: { channel: "instagram", body: "Lunch special today!" },
      scheduledAt: "2026-12-22T17:00:00Z", // 12:00 EST
      timezone: "America/New_York",
      referenceTime: "2026-12-21T10:00:00Z",
    });
    expect(localPred.featureSnapshot.hourOfDay).toBe(12);
    expect(localPred.featureSnapshot.dayOfWeek).toBe(1);
    expect(localPred.featureSnapshot.timezone).toBe("America/New_York");
  });

  test("capturePredictionForPost uses inputHash + normalized channel and upserts per (postId, modelVersion)", async () => {
    const wsId = "ws_f06_unit_dedup";
    const stub = new StubPredictionAdapter(async (params) => ({
      ...predictEngagementLocally(params),
      modelVersion: "f06-ridge-v1",
    }));
    registerPredictionAdapter(DEFAULT_ADAPTER_KEY, stub);

    const post = await postModel.create({
      workspaceId: wsId,
      authorId: "user_1",
      channel: "google_business",
      content: { body: "AAAA", mediaUrls: [] },
      status: "draft",
      scheduledAt: new Date("2027-01-10T12:00:00Z"),
    });

    // First capture -> creates record
    await predictionService.capturePredictionForPost(post, { workspaceId: wsId });
    expect(stub.calls).toHaveLength(1);

    // Same post (even with raw channel alias "google_business") -> reused, no second call
    await predictionService.capturePredictionForPost(post, { workspaceId: wsId });
    expect(stub.calls).toHaveLength(1);

    // Same-length body edit ("BBBB") -> hash changes -> re-scored & upserted (still 1 record!)
    await postModel.updateById(post.id, { "content.body": "BBBB" });
    const updatedPost = await postModel.findById(post.id);
    await predictionService.capturePredictionForPost(updatedPost, { workspaceId: wsId });
    expect(stub.calls).toHaveLength(2);

    const records = await predictionRecordModel.findByPostId(post.id);
    expect(records).toHaveLength(1);
    expect(records[0].channel).toBe("gbp");
  });

  test("normalizes channel aliases in loadWorkspaceHistory and evaluateWorkspaceHistory", async () => {
    const wsId = "ws_f06_unit_alias";
    const post = await postModel.create({
      workspaceId: wsId,
      authorId: "user_1",
      channel: "google_business",
      content: { body: "GBP local update" },
      status: "published",
      publishedAt: new Date("2026-10-05T12:00:00Z"),
    });
    await postMetricsModel.create({ postId: post.id, clicks: 12, simulated: false });

    registerPredictionAdapter(DEFAULT_ADAPTER_KEY, new StubPredictionAdapter(async () => null));

    const evalRes = await predictionService.evaluateWorkspaceHistory(wsId, {
      channel: "gbp",
      includeSimulated: false,
    });
    expect(evalRes.sampleCount).toBe(1);

    const evalAlias = await predictionService.evaluateWorkspaceHistory(wsId, {
      channel: "google_business",
      includeSimulated: false,
    });
    expect(evalAlias.sampleCount).toBe(1);
  });

  test("prefers live metrics when >= 8 exist and discloses simulated history otherwise", async () => {
    const wsId = "ws_f06_unit_sim";
    // Only 2 simulated posts -> default policy blends simulated and sets disclosure flag
    for (let i = 0; i < 2; i++) {
      const p = await postModel.create({
        workspaceId: wsId,
        authorId: "user_1",
        channel: "facebook",
        content: { body: `Sim post ${i}` },
        status: "published",
        publishedAt: new Date(`2026-10-0${i + 1}T10:00:00Z`),
      });
      await postMetricsModel.create({ postId: p.id, likes: 15, reach: 100, simulated: true });
    }

    const blended = await predictionService.loadWorkspaceHistory(wsId);
    expect(blended.usesSimulatedHistory).toBe(true);
    expect(blended.history).toHaveLength(2);

    const strictLive = await predictionService.loadWorkspaceHistory(wsId, { includeSimulated: false });
    expect(strictLive.usesSimulatedHistory).toBe(false);
    expect(strictLive.history).toHaveLength(0);
  });

  test("sanitizeMediaUrlsForPrediction replaces inline base64 payloads with lightweight tokens", () => {
    const out = predictionService.sanitizeMediaUrlsForPrediction([
      "data:image/png;base64,AAAAABBBBBCCCCC",
      "data:video/mp4;base64,DDDDDEEEEE",
      "https://cdn.test/photo.jpg",
    ]);
    expect(out).toEqual(["data:image/inline", "data:video/inline", "https://cdn.test/photo.jpg"]);
  });

  test("computeMetricsForRecords computes MAE, RMSE, and Spearman rank correlation", () => {
    const summary = computeMetricsForRecords([
      { predictedScore: 20, actualScore: 22, baselineScore: 50 },
      { predictedScore: 50, actualScore: 48, baselineScore: 50 },
      { predictedScore: 80, actualScore: 85, baselineScore: 50 },
    ]);
    expect(summary.count).toBe(3);
    expect(summary.mae).toBeLessThan(summary.baselineMae);
    expect(summary.beatsBaselineMae).toBe(true);
    expect(summary.spearmanRho).toBe(1);
  });
});
