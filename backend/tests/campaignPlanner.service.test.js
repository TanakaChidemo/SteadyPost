const BaseLlmAdapter = require("../src/services/llm/BaseLlmAdapter");
const { llmAdapterRegistry } = require("../src/services/llm/llmAdapterRegistry");
const campaignPlannerService = require("../src/services/campaignPlanner.service");

describe("Campaign Planner Service (F02, #14)", () => {
  afterEach(() => {
    llmAdapterRegistry.resetDefaults();
  });

  it("uses registered LLM adapter, normalizes channels, clamps copy, and attaches guardrails", async () => {
    class MockCampaignAdapter extends BaseLlmAdapter {
      constructor() {
        super("mock-campaign-ai");
      }
      async generateCampaignPlan(params) {
        return {
          name: "Espresso Tasting Launch",
          strategySummary: `Strategic rollout for: ${params.goal}`,
          contentPillars: ["Teaser", "Proof", "Booking CTA"],
          provider: "mock-campaign-ai",
          model: "mock-v1",
          posts: [
            {
              dayOffset: 0,
              suggestedTime: "09:00",
              channel: "twitter",
              pillar: "Teaser",
              title: "Launch Tweet",
              body: "A".repeat(350),
              hashtags: ["Coffee", "#LocalRoaster", "#ExtraTag"],
            },
            {
              dayOffset: 20, // beyond 7-day window -> must be clamped to endDate
              suggestedTime: "18:00",
              channel: "google_business",
              pillar: "Booking CTA",
              title: "GBP Offer",
              body: "Join our weekend espresso tasting class!",
              hashtags: ["Espresso"],
            },
          ],
        };
      }
    }

    llmAdapterRegistry.register("mock-campaign-ai", new MockCampaignAdapter());

    const startDate = "2026-12-10T09:00:00.000Z";
    const endDate = "2026-12-16T23:59:59.000Z";

    const plan = await campaignPlannerService.generateCampaignPlan({
      goal: "Promote our new weekend espresso tasting class",
      channels: ["twitter", "google_business"],
      startDate,
      endDate,
      postsPerWeek: 5,
      tone: "friendly",
      businessProfile: {
        businessType: "Coffee Shop",
        offer: "Weekend espresso tasting classes",
        audience: "Local coffee lovers",
        tone: ["friendly"],
        guardrails: { bannedClaims: [], requiredDisclosures: [] },
      },
      llmProvider: "mock-campaign-ai",
    });

    expect(plan.name).toBe("Espresso Tasting Launch");
    expect(plan.channels).toEqual(["twitter", "gbp"]);
    expect(plan.provider).toBe("mock-campaign-ai");
    expect(plan.posts).toHaveLength(2);

    const [tweet, gbp] = plan.posts;
    expect(tweet.channel).toBe("twitter");
    expect(tweet.body.length).toBeLessThanOrEqual(280);
    expect(tweet.hashtags).toHaveLength(2); // Twitter maxHashtags = 2
    expect(tweet.guardrails).toBeDefined();
    expect(typeof tweet.guardrails.score).toBe("number");

    expect(gbp.channel).toBe("gbp");
    expect(new Date(gbp.scheduledAt).getTime()).toBeLessThanOrEqual(new Date(endDate).getTime());
    expect(new Date(gbp.scheduledAt).getTime()).toBeGreaterThanOrEqual(new Date(startDate).getTime());
  });

  it("falls back to deterministic multi-phase planner when LLM adapter fails", async () => {
    class FailingAdapter extends BaseLlmAdapter {
      constructor() {
        super("mock-failing-ai");
      }
      async generateCampaignPlan() {
        throw new Error("Simulated AI outage");
      }
    }

    llmAdapterRegistry.register("mock-failing-ai", new FailingAdapter());

    const startDate = "2026-12-10";
    const endDate = "2026-12-16";

    const plan = await campaignPlannerService.generateCampaignPlan({
      goal: "Promote our holiday home cleaning bundle",
      channels: ["instagram", "facebook", "linkedin"],
      startDate,
      endDate,
      postsPerWeek: 6,
      tone: "professional",
      businessProfile: {
        businessType: "Cleaning Service",
        offer: "Eco-friendly holiday deep clean",
        audience: "Busy Austin homeowners",
        location: { city: "Austin" },
        tone: ["professional"],
      },
      llmProvider: "mock-failing-ai",
    });

    expect(plan.provider).toBe("template");
    expect(plan.posts).toHaveLength(6);
    expect(plan.contentPillars.length).toBeGreaterThanOrEqual(3);
    expect(plan.strategySummary).toContain("Busy Austin homeowners");

    const usedChannels = new Set(plan.posts.map((p) => p.channel));
    expect(usedChannels.has("instagram")).toBe(true);
    expect(usedChannels.has("facebook")).toBe(true);
    expect(usedChannels.has("linkedin")).toBe(true);

    for (const post of plan.posts) {
      const ts = new Date(post.scheduledAt).getTime();
      expect(ts).toBeGreaterThanOrEqual(new Date(plan.startDate).getTime());
      expect(ts).toBeLessThanOrEqual(new Date(plan.endDate).getTime());
      expect(post.guardrails).toBeDefined();
    }
  });

  it("rejects empty goals, inverted date ranges, and excessive durations", async () => {
    await expect(
      campaignPlannerService.generateCampaignPlan({ goal: "   " })
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      campaignPlannerService.generateCampaignPlan({
        goal: "Valid goal",
        startDate: "2026-12-20",
        endDate: "2026-12-10",
      })
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      campaignPlannerService.generateCampaignPlan({
        goal: "Valid goal",
        startDate: "2026-01-01",
        endDate: "2026-06-01",
      })
    ).rejects.toMatchObject({ status: 400 });
  });
});
