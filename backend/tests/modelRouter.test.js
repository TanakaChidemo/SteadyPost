const request = require("supertest");
const app = require("../src/app");
const { setupTestDB, teardownTestDB, createToken } = require("./testHelpers");
const BaseLlmAdapter = require("../src/services/llm/BaseLlmAdapter");
const {
  llmAdapterRegistry,
  registerLlmAdapter,
} = require("../src/services/llm/llmAdapterRegistry");
const { llmModelRouter } = require("../src/services/llm/modelRouter");
const userModel = require("../src/models/user.model");
const workspaceModel = require("../src/models/workspace.model");
const membershipModel = require("../src/models/membership.model");
const { closeQueues } = require("../src/queue");

jest.setTimeout(30000);

describe("LLM Round-Robin Model Router & Manual Override Across AI Endpoints", () => {
  let user;
  let workspaceA;
  let workspaceB;
  let tokenA;
  let tokenB;

  class RecordingLlmAdapter extends BaseLlmAdapter {
    constructor(models = null) {
      super("recording-llm");
      this.calls = [];
      this.models = models || [
        { id: "groq", label: "Groq", model: "groq-m", configured: true },
        { id: "openrouter", label: "OpenRouter", model: "or-m", configured: true },
        { id: "gemini", label: "Google Gemini", model: "gem-m", configured: true },
      ];
    }

    async getAvailableModels() {
      return { models: this.models, order: ["groq", "openrouter", "gemini"] };
    }

    async generateCaption(params) {
      this.calls.push({ op: "caption", ...params });
      return {
        platform: params.platform,
        tone: params.tone,
        caption: `Caption by ${params.modelProvider}: ${params.topic}`,
        provider: params.modelProvider,
        label: llmModelRouter.getProviderLabel(params.modelProvider),
        model: `${params.modelProvider}-m`,
        selectionMode: params.selectionMode,
        fallbackUsed: false,
        fallbackNotice: null,
        candidates: [
          {
            provider: params.modelProvider,
            label: llmModelRouter.getProviderLabel(params.modelProvider),
            model: `${params.modelProvider}-m`,
            caption: `Caption by ${params.modelProvider}: ${params.topic}`,
            status: "success",
            error: null,
          },
        ],
      };
    }

    async suggestHashtags(params) {
      this.calls.push({ op: "hashtags", ...params });
      return {
        platform: params.platform,
        hashtags: ["#Coffee", "#Local"],
        provider: params.modelProvider,
        label: llmModelRouter.getProviderLabel(params.modelProvider),
        model: `${params.modelProvider}-m`,
        selectionMode: params.selectionMode,
        fallbackUsed: false,
        fallbackNotice: null,
      };
    }

    async repurposeContent(params) {
      this.calls.push({ op: "repurpose", ...params });
      const repurposed = {};
      for (const t of params.targetPlatforms) {
        repurposed[t] = `[${params.modelProvider}:${t}] ${params.content}`;
      }
      return {
        sourcePlatform: params.sourcePlatform,
        repurposed,
        provider: params.modelProvider,
        label: llmModelRouter.getProviderLabel(params.modelProvider),
        model: `${params.modelProvider}-m`,
        selectionMode: params.selectionMode,
        fallbackUsed: false,
        fallbackNotice: null,
      };
    }

    async generateVariants(params) {
      this.calls.push({ op: "variants", ...params });
      return {
        idea: params.idea,
        tone: params.tone,
        provider: params.modelProvider,
        label: llmModelRouter.getProviderLabel(params.modelProvider),
        model: `${params.modelProvider}-m`,
        selectionMode: params.selectionMode,
        fallbackUsed: false,
        fallbackNotice: null,
        variants: params.channels.map((ch) => ({
          channel: ch,
          content: {
            title: `${ch} post`,
            body: `[${params.modelProvider}:${ch}] ${params.idea}`,
            hashtags: ["#Fresh"],
          },
          provider: params.modelProvider,
          model: `${params.modelProvider}-m`,
        })),
      };
    }

    async generateCampaignPlan(params) {
      this.calls.push({ op: "campaign", ...params });
      return {
        name: "Spring Launch",
        strategySummary: "Rotate across channels",
        contentPillars: ["Hook"],
        provider: params.modelProvider,
        label: llmModelRouter.getProviderLabel(params.modelProvider),
        model: `${params.modelProvider}-m`,
        selectionMode: params.selectionMode,
        fallbackUsed: false,
        fallbackNotice: null,
        posts: [
          {
            dayOffset: 0,
            suggestedTime: "09:30",
            channel: params.channels[0],
            pillar: "Hook",
            title: "Launch Post",
            body: `[${params.modelProvider}] ${params.goal}`,
            hashtags: ["#Launch"],
          },
        ],
      };
    }
  }

  beforeAll(async () => {
    await setupTestDB();
    user = await userModel.create({
      email: `model_router_${Date.now()}@example.com`,
      name: "Model Router Tester",
    });
    workspaceA = await workspaceModel.create({ name: "Venture A", ownerId: user.id });
    workspaceB = await workspaceModel.create({ name: "Venture B", ownerId: user.id });
    await userModel.setActiveWorkspace(user.id, workspaceA.id);
    await membershipModel.create({
      workspaceId: workspaceA.id,
      userId: user.id,
      role: "owner",
      status: "active",
      joinedAt: new Date(),
    });
    await membershipModel.create({
      workspaceId: workspaceB.id,
      userId: user.id,
      role: "owner",
      status: "active",
      joinedAt: new Date(),
    });
    tokenA = createToken({ ...user, activeWorkspaceId: workspaceA.id });
    tokenB = createToken({ ...user, activeWorkspaceId: workspaceB.id });
  });

  afterEach(() => {
    llmAdapterRegistry.resetDefaults();
    llmModelRouter.reset();
  });

  afterAll(async () => {
    await llmModelRouter.close();
    await closeQueues();
    llmAdapterRegistry.resetDefaults();
    for (const ws of [workspaceA, workspaceB]) {
      if (ws) {
        await workspaceModel.deleteOne({ _id: ws.id });
        await membershipModel.deleteOne({ workspaceId: ws.id });
      }
    }
    await teardownTestDB();
  });

  it("rotates round-robin across all AI endpoints per workspace and exposes GET /api/v1/ai/models", async () => {
    const adapter = new RecordingLlmAdapter();
    registerLlmAdapter("recording-llm", adapter);
    llmAdapterRegistry.setDefault("recording-llm");

    const status0 = await request(app)
      .get("/api/v1/ai/models")
      .set("Authorization", `Bearer ${tokenA}`)
      .set("X-Workspace-Id", workspaceA.id);
    expect(status0.status).toBe(200);
    expect(status0.body.nextProvider).toBe("groq");
    expect(status0.body.models).toHaveLength(3);

    // 1. Caption -> groq (next: openrouter)
    const r1 = await request(app)
      .post("/api/v1/ai/generate-caption")
      .set("Authorization", `Bearer ${tokenA}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({ topic: "Fresh croissants", platform: "instagram" });
    expect(r1.status).toBe(200);
    expect(r1.body.provider).toBe("groq");
    expect(r1.body.selectionMode).toBe("round_robin");
    expect(r1.body.nextProvider).toBe("openrouter");

    // 2. Variants -> openrouter (next: gemini)
    const r2 = await request(app)
      .post("/api/v1/posts/generate-variants")
      .set("Authorization", `Bearer ${tokenA}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({ idea: "Weekend brunch special", channels: ["instagram"] });
    expect(r2.status).toBe(200);
    expect(r2.body.provider).toBe("openrouter");
    expect(r2.body.nextProvider).toBe("gemini");

    // 3. Hashtags -> gemini (next: groq)
    const r3 = await request(app)
      .post("/api/v1/ai/suggest-hashtags")
      .set("Authorization", `Bearer ${tokenA}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({ content: "Freshly brewed espresso", platform: "instagram" });
    expect(r3.status).toBe(200);
    expect(r3.body.provider).toBe("gemini");
    expect(r3.body.nextProvider).toBe("groq");

    // 4. Campaign plan -> wraps back to groq (next: openrouter)
    const r4 = await request(app)
      .post("/api/v1/campaigns/plan")
      .set("Authorization", `Bearer ${tokenA}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({ goal: "Promote autumn coffee blend", channels: ["instagram"] });
    expect(r4.status).toBe(200);
    expect(r4.body.plan.provider).toBe("groq");
    expect(r4.body.plan.nextProvider).toBe("openrouter");

    // Workspace B maintains its own independent round-robin cursor (starts at groq)
    const rB = await request(app)
      .post("/api/v1/ai/generate-caption")
      .set("Authorization", `Bearer ${tokenB}`)
      .set("X-Workspace-Id", workspaceB.id)
      .send({ topic: "Independent workspace", platform: "instagram" });
    expect(rB.status).toBe(200);
    expect(rB.body.provider).toBe("groq");
    expect(rB.body.nextProvider).toBe("openrouter");
  });

  it("honors manual modelProvider without advancing the round-robin cursor and passes fallbackProviders", async () => {
    const adapter = new RecordingLlmAdapter();
    registerLlmAdapter("recording-llm", adapter);
    llmAdapterRegistry.setDefault("recording-llm");

    // Manual override to gemini while RR cursor is at groq
    const manual = await request(app)
      .post("/api/v1/ai/generate-caption")
      .set("Authorization", `Bearer ${tokenA}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({ topic: "Manual test", platform: "twitter", modelProvider: "gemini" });
    expect(manual.status).toBe(200);
    expect(manual.body.provider).toBe("gemini");
    expect(manual.body.selectionMode).toBe("manual");
    expect(manual.body.nextProvider).toBe("groq");
    expect(adapter.calls[0].fallbackProviders).toEqual(["groq", "openrouter"]);

    // Next auto request still starts at groq
    const auto = await request(app)
      .post("/api/v1/ai/generate-caption")
      .set("Authorization", `Bearer ${tokenA}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({ topic: "Auto test", platform: "twitter", modelProvider: "auto" });
    expect(auto.status).toBe(200);
    expect(auto.body.provider).toBe("groq");
    expect(auto.body.selectionMode).toBe("round_robin");
    expect(auto.body.nextProvider).toBe("openrouter");
  });

  it("skips unconfigured providers during round-robin rotation", async () => {
    const adapter = new RecordingLlmAdapter([
      { id: "groq", label: "Groq", model: "groq-m", configured: true },
      { id: "openrouter", label: "OpenRouter", model: "or-m", configured: false },
      { id: "gemini", label: "Google Gemini", model: "gem-m", configured: true },
    ]);
    registerLlmAdapter("recording-llm", adapter);
    llmAdapterRegistry.setDefault("recording-llm");

    const r1 = await request(app)
      .post("/api/v1/ai/generate-caption")
      .set("Authorization", `Bearer ${tokenA}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({ topic: "One" });
    const r2 = await request(app)
      .post("/api/v1/ai/generate-caption")
      .set("Authorization", `Bearer ${tokenA}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({ topic: "Two" });
    const r3 = await request(app)
      .post("/api/v1/ai/generate-caption")
      .set("Authorization", `Bearer ${tokenA}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({ topic: "Three" });

    expect([r1.body.provider, r2.body.provider, r3.body.provider]).toEqual([
      "groq",
      "gemini",
      "groq",
    ]);
  });

  it("returns 400 when an unsupported modelProvider is requested", async () => {
    const res = await request(app)
      .post("/api/v1/ai/generate-caption")
      .set("Authorization", `Bearer ${tokenA}`)
      .set("X-Workspace-Id", workspaceA.id)
      .send({ topic: "Coffee", modelProvider: "invalid-model" });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("Unsupported modelProvider");
  });
});
