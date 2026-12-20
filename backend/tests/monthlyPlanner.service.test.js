const BaseLlmAdapter = require("../src/services/llm/BaseLlmAdapter");
const { llmAdapterRegistry } = require("../src/services/llm/llmAdapterRegistry");
const monthlyPlannerService = require("../src/services/monthlyPlanner.service");

describe("Monthly Content Planner Service (#16)", () => {
  afterEach(() => {
    llmAdapterRegistry.resetDefaults();
  });

  it("resolves a calendar month window and returns seasonal + local city suggestions", () => {
    const window = monthlyPlannerService.resolveMonthWindow({ month: "2026-12" });
    expect(window.monthKey).toBe("2026-12");
    expect(window.monthLabel).toBe("December 2026");
    expect(window.startDate.toISOString()).toBe("2026-12-01T09:00:00.000Z");
    expect(window.endDate.toISOString()).toBe("2026-12-31T23:59:59.999Z");
    expect(window.spanDays).toBe(30);

    const suggestions = monthlyPlannerService.getSeasonalEventsForMonth("2026-12", {
      location: { city: "Portland" },
    });
    expect(suggestions.length).toBeGreaterThanOrEqual(4);
    expect(suggestions.some((s) => s.title.includes("Portland"))).toBe(true);
    expect(suggestions.every((s) => s.date.startsWith("2026-12-"))).toBe(true);
  });

  it("generates a full month of seasonal, promotion, offer, and testimonial posts via fallback", async () => {
    class FailingAdapter extends BaseLlmAdapter {
      constructor() {
        super("mock-failing-monthly");
      }
      async generateCampaignPlan() {
        throw new Error("Offline");
      }
    }
    llmAdapterRegistry.register("mock-failing-monthly", new FailingAdapter());

    const plan = await monthlyPlannerService.generateMonthlyPlan({
      month: "2027-01",
      channels: ["instagram", "twitter"],
      postsPerWeek: 4,
      tone: "friendly",
      events: [{ title: "Neighborhood Art Walk", date: "2027-01-15", notes: "Evening gallery crawl" }],
      promotions: [{ title: "Winter Roast Blend" }],
      offers: [{ title: "20% Off Morning Lattes", codeOrCta: "Use code WINTER20" }],
      testimonials: [{ quote: "Best sourdough and espresso in town!", author: "Maya R." }],
      businessProfile: {
        businessType: "Cafe & Bakery",
        offer: "Fresh sourdough & specialty coffee",
        audience: "Local neighbors",
        location: { city: "Seattle" },
        tone: ["friendly"],
        guardrails: { bannedClaims: [], requiredDisclosures: [] },
      },
      llmProvider: "mock-failing-monthly",
    });

    expect(plan.planType).toBe("monthly");
    expect(plan.month).toBe("2027-01");
    expect(plan.monthLabel).toBe("January 2027");
    expect(plan.fallbackUsed).toBe(true);
    expect(plan.posts.length).toBeGreaterThanOrEqual(16);

    // Every category represented
    expect(plan.categoryBreakdown.seasonal).toBeGreaterThan(0);
    expect(plan.categoryBreakdown.promotion).toBeGreaterThan(0);
    expect(plan.categoryBreakdown.offer).toBeGreaterThan(0);
    expect(plan.categoryBreakdown.testimonial).toBeGreaterThan(0);

    // Dated event lands on requested day (2027-01-15)
    const artWalkPost = plan.posts.find((p) => p.title === "Neighborhood Art Walk");
    expect(artWalkPost).toBeDefined();
    expect(artWalkPost.scheduledAt.startsWith("2027-01-15")).toBe(true);
    expect(artWalkPost.category).toBe("seasonal");

    // User-supplied promotion, offer, and testimonial appear in generated copy
    expect(plan.posts.some((p) => p.body.includes("Winter Roast Blend"))).toBe(true);
    expect(plan.posts.some((p) => p.body.includes("20% Off Morning Lattes"))).toBe(true);
    expect(plan.posts.some((p) => p.body.includes("Best sourdough and espresso in town!"))).toBe(true);

    // Guardrails audited on every post & Twitter posts clamped
    for (const post of plan.posts) {
      expect(post.guardrails).toBeDefined();
      if (post.channel === "twitter") {
        expect(post.body.length).toBeLessThanOrEqual(280);
      }
    }
  });

  it("uses registered LLM adapter when available and respects category subset", async () => {
    class MockMonthlyAdapter extends BaseLlmAdapter {
      constructor() {
        super("mock-monthly-ai");
      }
      async generateCampaignPlan() {
        return {
          name: "Feb Offers & Proof",
          strategySummary: "Focus on offers and customer testimonials.",
          provider: "mock-monthly-ai",
          model: "mock-v1",
          posts: [
            { dayOffset: 1, channel: "instagram", title: "Offer 1", body: "15% off all orders this week!" },
            { dayOffset: 5, channel: "facebook", title: "Review 1", body: '"Loved the service!" — Alex' },
          ],
        };
      }
    }
    llmAdapterRegistry.register("mock-monthly-ai", new MockMonthlyAdapter());

    const plan = await monthlyPlannerService.generateMonthlyPlan({
      month: "2027-02",
      channels: ["instagram", "facebook"],
      categories: ["offer", "testimonial"],
      llmProvider: "mock-monthly-ai",
    });

    expect(plan.provider).toBe("mock-monthly-ai");
    expect(plan.categories).toEqual(["offer", "testimonial"]);
    expect(plan.posts).toHaveLength(2);
    expect(plan.posts[0].category).toBe("offer");
    expect(plan.posts[1].category).toBe("testimonial");
  });

  it("rejects invalid month format", async () => {
    await expect(
      monthlyPlannerService.generateMonthlyPlan({ month: "2027-13" })
    ).rejects.toMatchObject({ status: 400 });
  });
});
