const BaseLlmAdapter = require("../src/services/llm/BaseLlmAdapter");
const { llmAdapterRegistry } = require("../src/services/llm/llmAdapterRegistry");
const monthlyPlannerService = require("../src/services/monthlyPlanner.service");
const { pinDate } = require("./pinDate");

// The months below are hard-coded, so "today" has to stay before them.
pinDate("2026-12-15T10:00:00.000Z");

describe("Monthly Content Planner Service (#16)", () => {
  afterEach(() => {
    llmAdapterRegistry.resetDefaults();
  });

  it("resolves a calendar month window and returns seasonal + local city suggestions", () => {
    const window = monthlyPlannerService.resolveMonthWindow({ month: "2027-01" });
    expect(window.monthKey).toBe("2027-01");
    expect(window.monthLabel).toBe("January 2027");
    expect(window.startDate.toISOString()).toBe("2027-01-01T09:00:00.000Z");
    expect(window.endDate.toISOString()).toBe("2027-01-31T23:59:59.999Z");
    expect(window.spanDays).toBe(30);

    const suggestions = monthlyPlannerService.getSeasonalEventsForMonth("2027-01", {
      location: { city: "Portland" },
    });
    expect(suggestions.length).toBeGreaterThanOrEqual(4);
    expect(suggestions.some((s) => s.title.includes("Portland"))).toBe(true);
    expect(suggestions.every((s) => s.date.startsWith("2027-01-"))).toBe(true);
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
      totalPosts: 2,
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

  it("distributes 60 posts evenly across a 31-day month without piling up on the last day", async () => {
    const plan = await monthlyPlannerService.generateMonthlyPlan({
      month: "2027-01",
      postsPerWeek: 14,
      totalPosts: 60,
      channels: ["instagram"],
    });
    expect(plan.posts).toHaveLength(60);
    const countsByDay = {};
    for (const p of plan.posts) {
      const day = p.scheduledAt.slice(0, 10);
      countsByDay[day] = (countsByDay[day] || 0) + 1;
    }
    const maxPerDay = Math.max(...Object.values(countsByDay));
    expect(maxPerDay).toBeLessThanOrEqual(3);
    expect(Object.keys(countsByDay).length).toBeGreaterThanOrEqual(28);
  });

  it("starts current month tomorrow and rejects months that have already ended", () => {
    const now = new Date("2026-12-20T10:00:00.000Z");
    const dec = monthlyPlannerService.resolveMonthWindow({ month: "2026-12", now });
    expect(dec.startDate.toISOString()).toBe("2026-12-21T09:00:00.000Z");
    expect(dec.endDate.toISOString()).toBe("2026-12-31T23:59:59.999Z");

    expect(() =>
      monthlyPlannerService.resolveMonthWindow({ month: "2026-11", now })
    ).toThrow(/already ended/i);

    const decEvents = monthlyPlannerService.getSeasonalEventsForMonth("2026-12", null, now);
    expect(decEvents.every((e) => e.date >= "2026-12-21")).toBe(true);
  });

  it("truncates goal to <= 2000 chars even with many long testimonials", async () => {
    const testimonials = Array.from({ length: 10 }, (_, i) => ({
      quote: `Customer review ${i}: ` + "x".repeat(400),
      author: `User ${i}`,
    }));
    const plan = await monthlyPlannerService.generateMonthlyPlan({
      month: "2027-05",
      testimonials,
    });
    expect(plan.goal.length).toBeLessThanOrEqual(2000);
  });

  it("ignores out-of-month event dates and does not repeat user-picked dated events", async () => {
    const plan = await monthlyPlannerService.generateMonthlyPlan({
      month: "2027-04",
      postsPerWeek: 4,
      events: [
        { title: "First Day of Spring", date: "2027-03-20" }, // wrong month -> not pinned to Apr 1
        { title: "April Local Market", date: "2027-04-12" },
      ],
    });
    const springPosts = plan.posts.filter((p) => p.title === "First Day of Spring");
    expect(springPosts).toHaveLength(0);
    const marketPosts = plan.posts.filter((p) => p.title === "April Local Market");
    expect(marketPosts).toHaveLength(1);
    expect(marketPosts[0].scheduledAt.startsWith("2027-04-12")).toBe(true);
  });

  it("uses slot channel and category as source of truth and fills short AI responses (< 30 posts)", async () => {
    let capturedSlots = [];
    class ShortAdapter extends BaseLlmAdapter {
      constructor() {
        super("mock-short-ai");
      }
      async generateCampaignPlan(params) {
        capturedSlots = params.slots || [];
        return {
          name: "Short AI Plan",
          provider: "mock-short-ai",
          model: "mock-v1",
          posts: [
            { slotIndex: 0, channel: "twitter", category: "testimonial", body: "" }, // skipped
            { slotIndex: 1, channel: "twitter", category: "testimonial", title: "Slot 1", body: "AI copy for slot 1" },
            { slotIndex: 2, channel: "twitter", category: "offer", title: "Slot 2", body: "AI copy for slot 2" },
          ],
        };
      }
    }
    llmAdapterRegistry.register("mock-short-ai", new ShortAdapter());

    const plan = await monthlyPlannerService.generateMonthlyPlan({
      month: "2027-06",
      postsPerWeek: 4,
      channels: ["instagram", "facebook"],
      categories: ["seasonal", "promotion", "offer", "testimonial"],
      llmProvider: "mock-short-ai",
    });

    // Short AI response (< 30 posts) still fills all remaining planned slots
    expect(capturedSlots.length).toBeGreaterThanOrEqual(16);
    expect(plan.posts).toHaveLength(capturedSlots.length);

    // Slot channel & category are authoritative even when AI returns different ones
    for (let i = 0; i < plan.posts.length; i += 1) {
      expect(plan.posts[i].channel).toBe(capturedSlots[i].channel);
      expect(plan.posts[i].category).toBe(capturedSlots[i].category);
    }
    expect(plan.posts[1].body).toBe("AI copy for slot 1");
    expect(plan.posts[2].body).toBe("AI copy for slot 2");
  });

  it("ignores AI service template fallback (provider === 'template') and uses monthly slot fallback", async () => {
    class TemplateFallbackAdapter extends BaseLlmAdapter {
      constructor() {
        super("mock-py-template");
      }
      async generateCampaignPlan() {
        return {
          name: "Generic Goal Plan",
          provider: "template",
          model: "template-fallback",
          posts: [
            {
              dayOffset: 0,
              channel: "instagram",
              pillar: "Announcement & Hook",
              title: "Generic Arc Post",
              body: "Introducing our latest focus: generic goal copy",
            },
          ],
        };
      }
    }
    llmAdapterRegistry.register("mock-py-template", new TemplateFallbackAdapter());

    const plan = await monthlyPlannerService.generateMonthlyPlan({
      month: "2027-08",
      postsPerWeek: 2,
      channels: ["instagram", "facebook"],
      offers: [{ title: "25% Off Summer Drinks", codeOrCta: "Use SUMMER25" }],
      testimonials: [{ quote: "Best cold brew in the city!", author: "Taylor" }],
      llmProvider: "mock-py-template",
    });

    expect(plan.fallbackUsed).toBe(true);
    expect(plan.provider).toBe("template");
    expect(plan.posts.length).toBeGreaterThanOrEqual(8);
    expect(plan.posts.some((p) => p.body.includes("Introducing our latest focus"))).toBe(false);
    expect(plan.posts.some((p) => p.body.includes("25% Off Summer Drinks"))).toBe(true);
    expect(plan.posts.some((p) => p.body.includes("Best cold brew in the city!"))).toBe(true);
  });

  it("derives category and dated-event schedule from pre-built slots when AI omits category", async () => {
    let capturedSlots = null;
    class SlotFollowingAdapter extends BaseLlmAdapter {
      constructor() {
        super("mock-slot-ai");
      }
      async generateCampaignPlan(params) {
        capturedSlots = params.slots;
        return {
          name: "Slot-Driven AI Plan",
          provider: "mock-slot-ai",
          model: "mock-v1",
          posts: params.slots.map((s) => ({
            // Intentionally omit category and return generic F02 pillar
            slotIndex: s.slotIndex,
            channel: s.channel,
            pillar: "Announcement & Hook",
            title: s.title,
            body: `Copy for [${s.category}]: ${s.title}`,
          })),
        };
      }
    }
    llmAdapterRegistry.register("mock-slot-ai", new SlotFollowingAdapter());

    const plan = await monthlyPlannerService.generateMonthlyPlan({
      month: "2027-07",
      postsPerWeek: 1,
      channels: ["instagram", "facebook"],
      events: [{ title: "Summer Street Fair", date: "2027-07-18" }],
      promotions: [{ title: "Iced Matcha Flight" }],
      offers: [{ title: "Buy 1 Get 1 Cold Brew" }],
      testimonials: [{ quote: "Best iced latte in town!", author: "Sam" }],
      llmProvider: "mock-slot-ai",
    });

    expect(Array.isArray(capturedSlots)).toBe(true);
    expect(capturedSlots.length).toBeGreaterThanOrEqual(4);
    expect(plan.posts).toHaveLength(capturedSlots.length);

    // Every post's category and pillar came from its slot and matches its content
    for (let i = 0; i < plan.posts.length; i += 1) {
      expect(plan.posts[i].category).toBe(capturedSlots[i].category);
      expect(plan.posts[i].body).toContain(`[${plan.posts[i].category}]`);
    }

    // Dated event lands on its exact requested date on the AI path
    const fairPost = plan.posts.find((p) => p.title === "Summer Street Fair");
    expect(fairPost).toBeDefined();
    expect(fairPost.category).toBe("seasonal");
    expect(fairPost.scheduledAt.startsWith("2027-07-18")).toBe(true);
  });
});
