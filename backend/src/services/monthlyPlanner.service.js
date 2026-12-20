const { getLlmAdapter, llmAdapterRegistry } = require("./llm/llmAdapterRegistry");
const { llmModelRouter } = require("./llm/modelRouter");
const { PLATFORM_SPECS, clampText, extractKeywords } = require("./contentAdaptation.service");
const guardrailsService = require("./guardrails/guardrailsService");
const {
  normalizeChannel,
  normalizeChannels,
  resolveDateWindow,
  buildScheduledAt,
  formatChannelBody,
} = require("./campaignPlanner.service");

const MAX_MONTHLY_POSTS = 60;
const MONTHLY_POST_TIMES = ["09:30", "12:30", "15:00", "17:30", "19:30"];

const MONTHLY_CATEGORIES = {
  seasonal: {
    id: "seasonal",
    label: "Seasonal & Local Events",
    pillar: "Seasonal & Local Events",
  },
  promotion: {
    id: "promotion",
    label: "Promotions",
    pillar: "Promotions",
  },
  offer: {
    id: "offer",
    label: "Offers & Deals",
    pillar: "Offers & Deals",
  },
  testimonial: {
    id: "testimonial",
    label: "Testimonials & Proof",
    pillar: "Testimonials & Proof",
  },
};

const VALID_CATEGORY_IDS = Object.keys(MONTHLY_CATEGORIES);

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const SEASONAL_TEMPLATES_BY_MONTH = {
  1: [
    { title: "New Year Fresh Start", suggestedDay: 2, notes: "Kick off the year with resolutions and fresh routines" },
    { title: "Winter Warm-Up & Mid-Month Check-In", suggestedDay: 15, notes: "Cozy winter favorites and mid-month tips" },
    { title: "Local Community Appreciation", suggestedDay: 24, notes: "Spotlight neighbors and local partners" },
  ],
  2: [
    { title: "February Community Love", suggestedDay: 7, notes: "Celebrate loyal customers and local favorites" },
    { title: "Valentine's / Treat Yourself Feature", suggestedDay: 13, notes: "Gift ideas, pairings, or self-care specials" },
    { title: "Late-Winter Spotlight", suggestedDay: 22, notes: "Highlight seasonal staples before spring" },
  ],
  3: [
    { title: "Spring Refresh Kickoff", suggestedDay: 5, notes: "New season arrivals and spring prep" },
    { title: "First Day of Spring", suggestedDay: 20, notes: "Seasonal shift and fresh energy" },
    { title: "Local Spring Weekend Guide", suggestedDay: 27, notes: "Weekend plans and neighborhood tie-ins" },
  ],
  4: [
    { title: "Spring Showcase", suggestedDay: 6, notes: "Highlight top spring services or products" },
    { title: "Earth Day / Sustainability Spotlight", suggestedDay: 21, notes: "Eco-friendly practices and community care" },
    { title: "End-of-Month Spring Wrap", suggestedDay: 28, notes: "Prepare customers for May" },
  ],
  5: [
    { title: "May Kickoff & Outdoor Season", suggestedDay: 4, notes: "Warm-weather favorites and outdoor moments" },
    { title: "Appreciation Weekend", suggestedDay: 11, notes: "Thanking families, hosts, and regulars" },
    { title: "Long Weekend Prep", suggestedDay: 23, notes: "Holiday weekend hours and specials" },
  ],
  6: [
    { title: "Summer Kickoff", suggestedDay: 3, notes: "Welcome summer with seasonal highlights" },
    { title: "Summer Solstice Feature", suggestedDay: 20, notes: "Longest day of the year celebration" },
    { title: "Local Summer Events Tie-In", suggestedDay: 26, notes: "Community markets, fairs, and weekend visits" },
  ],
  7: [
    { title: "Mid-Summer Celebration", suggestedDay: 4, notes: "Festive summer favorites and gatherings" },
    { title: "Beat-the-Heat Mid-Month Feature", suggestedDay: 16, notes: "Refreshing picks and summer tips" },
    { title: "Customer Summer Favorites", suggestedDay: 25, notes: "Most-loved items this season" },
  ],
  8: [
    { title: "Late Summer Spotlight", suggestedDay: 6, notes: "Savor the last weeks of summer" },
    { title: "Back-to-Routine / Back-to-School Prep", suggestedDay: 18, notes: "Helpful prep for busy fall schedules" },
    { title: "Neighborhood End-of-Summer", suggestedDay: 28, notes: "Local wrap-up before September" },
  ],
  9: [
    { title: "Fall Kickoff & New Arrivals", suggestedDay: 4, notes: "Introduce autumn themes and offerings" },
    { title: "First Day of Fall", suggestedDay: 22, notes: "Cozy season transition" },
    { title: "Local Autumn Weekend", suggestedDay: 27, notes: "Community fall happenings" },
  ],
  10: [
    { title: "October Seasonal Favorites", suggestedDay: 6, notes: "Autumn classics and customer picks" },
    { title: "Fall Community Event", suggestedDay: 18, notes: "Local markets, festivals, or neighborhood fun" },
    { title: "End-of-October Festivities", suggestedDay: 29, notes: "Festive seasonal wrap-up" },
  ],
  11: [
    { title: "Gratitude & Customer Appreciation", suggestedDay: 7, notes: "Thank the community for their support" },
    { title: "Early Holiday Preview", suggestedDay: 18, notes: "Gift ideas and early bookings" },
    { title: "Small Business Saturday", suggestedDay: 27, notes: "Shop local and support neighborhood businesses" },
  ],
  12: [
    { title: "December Holiday Kickoff", suggestedDay: 3, notes: "Festive season launch and gift ideas" },
    { title: "Winter Cozy & Gift Guide", suggestedDay: 14, notes: "Curated picks for holiday shoppers" },
    { title: "Year-End Thank You & New Year Preview", suggestedDay: 29, notes: "Reflect on the year with customers" },
  ],
};

function parseMonthKey(rawMonth) {
  if (!rawMonth || typeof rawMonth !== "string") return null;
  const match = rawMonth.trim().match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  if (monthNumber < 1 || monthNumber > 12 || year < 2020 || year > 2100) return null;
  return { year, monthNumber, monthKey: `${year}-${String(monthNumber).padStart(2, "0")}` };
}

function getDefaultMonthKey(now = new Date()) {
  const year = now.getUTCMonth() === 11 ? now.getUTCFullYear() + 1 : now.getUTCFullYear();
  const monthNumber = ((now.getUTCMonth() + 1) % 12) + 1;
  return `${year}-${String(monthNumber).padStart(2, "0")}`;
}

function resolveMonthWindow({ month, startDate, endDate, now = new Date() } = {}) {
  if (startDate && endDate) {
    const window = resolveDateWindow({ startDate, endDate });
    const s = window.startDate;
    const monthNumber = s.getUTCMonth() + 1;
    const year = s.getUTCFullYear();
    const monthKey = `${year}-${String(monthNumber).padStart(2, "0")}`;
    return {
      ...window,
      monthKey,
      monthNumber,
      year,
      monthLabel: `${MONTH_NAMES[monthNumber - 1]} ${year}`,
    };
  }

  const parsed =
    month !== undefined && month !== null && month !== ""
      ? parseMonthKey(month)
      : parseMonthKey(getDefaultMonthKey(now));
  if (!parsed) {
    const err = new Error("Invalid month format. Expected YYYY-MM");
    err.status = 400;
    throw err;
  }

  const { year, monthNumber, monthKey } = parsed;
  const monthStart = new Date(Date.UTC(year, monthNumber - 1, 1, 9, 0, 0));
  const monthEnd = new Date(Date.UTC(year, monthNumber, 0, 23, 59, 59, 999));
  const tomorrowUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 9, 0, 0));

  if (monthEnd.getTime() < tomorrowUtc.getTime()) {
    const err = new Error("Cannot plan a month that has already ended");
    err.status = 400;
    throw err;
  }

  const effectiveStart = monthStart.getTime() < tomorrowUtc.getTime() ? tomorrowUtc : monthStart;
  const spanDays = Math.max(0, Math.floor((monthEnd.getTime() - effectiveStart.getTime()) / (24 * 60 * 60 * 1000)));

  return {
    startDate: effectiveStart,
    endDate: monthEnd,
    spanDays,
    monthKey,
    monthNumber,
    year,
    monthLabel: `${MONTH_NAMES[monthNumber - 1]} ${year}`,
  };
}

function getSeasonalEventsForMonth(monthKey, businessProfile = null, now = new Date()) {
  const parsed = parseMonthKey(monthKey) || parseMonthKey(getDefaultMonthKey(now));
  const baseEvents = SEASONAL_TEMPLATES_BY_MONTH[parsed.monthNumber] || [];
  const city = String(businessProfile?.location?.city || "").trim();
  const daysInMonth = new Date(Date.UTC(parsed.year, parsed.monthNumber, 0)).getUTCDate();
  const tomorrowKey = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1))
    .toISOString()
    .slice(0, 10);

  const suggestions = baseEvents.map((ev) => {
    const day = Math.min(ev.suggestedDay, daysInMonth);
    const date = `${parsed.monthKey}-${String(day).padStart(2, "0")}`;
    return {
      title: ev.title,
      date,
      notes: ev.notes,
      category: "seasonal",
    };
  });

  if (city) {
    suggestions.push({
      title: `${city} Local Community Spotlight`,
      date: `${parsed.monthKey}-${String(Math.min(19, daysInMonth)).padStart(2, "0")}`,
      notes: `Connect with neighbors and local happenings in ${city}`,
      category: "seasonal",
    });
  }

  return suggestions.filter((ev) => ev.date >= tomorrowKey);
}

function normalizeCategories(categories) {
  if (!Array.isArray(categories) || categories.length === 0) {
    return [...VALID_CATEGORY_IDS];
  }
  const valid = [...new Set(categories.map((c) => String(c || "").trim().toLowerCase()).filter((c) => MONTHLY_CATEGORIES[c]))];
  if (valid.length === 0) {
    const err = new Error(`At least one valid category is required: ${VALID_CATEGORY_IDS.join(", ")}`);
    err.status = 400;
    throw err;
  }
  return valid;
}

function computeMonthlyTotalPosts({ spanDays, postsPerWeek = 4, totalPosts = null }) {
  if (totalPosts !== null && totalPosts !== undefined) {
    const n = Number(totalPosts);
    if (!Number.isFinite(n) || n < 1) return 1;
    return Math.min(Math.round(n), MAX_MONTHLY_POSTS);
  }
  const perWeek = Math.max(1, Math.min(Number(postsPerWeek) || 4, 14));
  const durationDays = Math.max(1, spanDays + 1);
  const computed = Math.round((perWeek * durationDays) / 7);
  return Math.max(4, Math.min(computed, MAX_MONTHLY_POSTS));
}

function clampDayOffset(dateStr, window) {
  if (!dateStr) return null;
  const trimmed = String(dateStr).trim();
  const d = new Date(trimmed.length === 10 ? `${trimmed}T09:30:00.000Z` : trimmed);
  if (Number.isNaN(d.getTime())) return null;
  const windowStartDay = new Date(
    Date.UTC(
      window.startDate.getUTCFullYear(),
      window.startDate.getUTCMonth(),
      window.startDate.getUTCDate(),
      0,
      0,
      0,
      0
    )
  );
  if (d.getTime() < windowStartDay.getTime() || d.getTime() > window.endDate.getTime()) {
    return null;
  }
  const diff = Math.floor((d.getTime() - windowStartDay.getTime()) / (24 * 60 * 60 * 1000));
  return Math.max(0, Math.min(diff, window.spanDays));
}

function buildCategoryPostContent({
  category,
  slotCursor,
  monthLabel,
  ctx,
  events,
  promotions,
  offers,
  testimonials,
}) {
  if (category === "seasonal") {
    const item = events[slotCursor.seasonal % Math.max(1, events.length)];
    slotCursor.seasonal += 1;
    if (item) {
      const detail = item.notes ? ` ${item.notes}.` : "";
      return {
        title: item.title,
        rawBody: `${item.title} (${monthLabel}):${detail} Celebrate with ${ctx.offerShort}${ctx.locationSuffix} — stop by or message us to plan your visit.`,
        cta: "Save this date and share with a friend!",
      };
    }
    return {
      title: `${monthLabel} Seasonal Spotlight`,
      rawBody: `Happy ${monthLabel}${ctx.locationSuffix}! We're celebrating the season with ${ctx.offerShort} tailored for ${ctx.audienceLabel}.`,
      cta: "Tell us what you're looking forward to this month!",
    };
  }

  if (category === "promotion") {
    const item = promotions[slotCursor.promotion % Math.max(1, promotions.length)];
    slotCursor.promotion += 1;
    if (item) {
      const detail = item.details ? ` ${item.details}` : "";
      return {
        title: `Promo: ${item.title}`,
        rawBody: `Featured this month: ${item.title}.${detail} Designed for ${ctx.audienceLabel}${ctx.locationSuffix}.`,
        cta: "Tap our link or message us to book yours.",
      };
    }
    return {
      title: `${monthLabel} Featured Spotlight`,
      rawBody: `Spotlight on ${ctx.offerShort}: see why ${ctx.audienceLabel}${ctx.locationSuffix} make this a ${monthLabel} favorite.`,
      cta: "Reach out today to learn more or reserve your spot.",
    };
  }

  if (category === "offer") {
    const item = offers[slotCursor.offer % Math.max(1, offers.length)];
    slotCursor.offer += 1;
    if (item) {
      const detail = item.details ? ` ${item.details}` : "";
      const code = item.codeOrCta ? ` (${item.codeOrCta})` : "";
      return {
        title: `Offer: ${item.title}`,
        rawBody: `${monthLabel} special offer: ${item.title}${code}.${detail} Available for a limited time${ctx.locationSuffix}.`,
        cta: item.codeOrCta || "Claim this offer before the end of the month!",
      };
    }
    return {
      title: `${monthLabel} Special Offer`,
      rawBody: `Limited-time ${monthLabel} offer on ${ctx.offerShort}${ctx.locationSuffix}. Treat yourself or share with someone who would love it.`,
      cta: "Message us or visit this week to claim.",
    };
  }

  // testimonial
  const item = testimonials[slotCursor.testimonial % Math.max(1, testimonials.length)];
  slotCursor.testimonial += 1;
  if (item && item.quote) {
    const attribution = item.author ? ` — ${item.author}` : " — Happy Customer";
    return {
      title: item.author ? `Customer Story: ${item.author}` : "Customer Testimonial",
      rawBody: `"${item.quote}"${attribution}\n\nThank you to ${ctx.audienceLabel}${ctx.locationSuffix} for trusting us with ${ctx.offerShort}!`,
      cta: "Have a favorite moment with us? Leave a review or drop a comment!",
    };
  }
  return {
    title: "Customer Love & Proof",
    rawBody: `Real feedback from ${ctx.audienceLabel}${ctx.locationSuffix} keeps us going every single week. Thank you for choosing ${ctx.offerShort}!`,
    cta: "Tag us in your photos or share your experience below.",
  };
}

function buildMonthlySlots({
  window,
  channels,
  categories,
  totalPosts,
  tone,
  businessProfile,
  events = [],
  promotions = [],
  offers = [],
  testimonials = [],
}) {
  const offer = String(businessProfile?.offer || "").trim();
  const audience = String(businessProfile?.audience || "").trim();
  const city = String(businessProfile?.location?.city || "").trim();
  const ctx = {
    offerShort: offer || "our products and services",
    audienceLabel: audience || "our community",
    locationSuffix: city ? ` in ${city}` : "",
  };

  const userSuppliedEvents = events.length > 0;
  const effectiveEvents = userSuppliedEvents
    ? events
    : getSeasonalEventsForMonth(window.monthKey, businessProfile);

  // Separate dated events so they land on their exact requested calendar day;
  // events outside the month window are ignored as dated pins
  const datedEvents = effectiveEvents
    .map((ev) => ({ ...ev, dayOffset: clampDayOffset(ev.date, window) }))
    .filter((ev) => ev.dayOffset !== null);
  const undatedEvents = effectiveEvents.filter((ev) => !ev.date);

  const slotCursor = { seasonal: 0, promotion: 0, offer: 0, testimonial: 0 };
  const slots = [];
  const dayPostCounts = new Map();

  // 1. Place dated seasonal/local events first if "seasonal" is enabled
  if (categories.includes("seasonal")) {
    for (let i = 0; i < Math.min(datedEvents.length, totalPosts); i += 1) {
      const ev = datedEvents[i];
      const channel = channels[i % channels.length];
      const spec = PLATFORM_SPECS[channel] || PLATFORM_SPECS.instagram;
      const countOnDay = dayPostCounts.get(ev.dayOffset) || 0;
      const suggestedTime = MONTHLY_POST_TIMES[countOnDay % MONTHLY_POST_TIMES.length];
      dayPostCounts.set(ev.dayOffset, countOnDay + 1);
      const scheduledAt = buildScheduledAt(window.startDate, window.endDate, ev.dayOffset, suggestedTime);
      const detail = ev.notes ? ` ${ev.notes}.` : "";
      const rawBody = `${ev.title} (${window.monthLabel}):${detail} Celebrate with ${ctx.offerShort}${ctx.locationSuffix} — stop by or message us to join in.`;
      const cta = "Save this date and share with a friend!";
      const body = formatChannelBody(channel, rawBody, cta, tone);
      const hashtags = extractKeywords(`${ev.title} ${offer} ${window.monthLabel}`, spec.maxHashtags);

      slots.push({
        slotIndex: slots.length,
        dayOffset: ev.dayOffset,
        suggestedTime,
        scheduledAt: scheduledAt.toISOString(),
        channel,
        category: "seasonal",
        pillar: MONTHLY_CATEGORIES.seasonal.pillar,
        title: ev.title,
        brief: `Seasonal/local event post for "${ev.title}" on ${scheduledAt.toISOString().slice(0, 10)}${detail}`,
        body,
        hashtags,
        callToAction: cta,
        charCount: body.length,
        maxChars: spec.maxChars,
        provider: "template",
        model: "monthly-template-fallback",
      });
    }
  }

  // 2. Fill remaining slots evenly across the month, rotating categories & channels
  const remaining = Math.max(0, totalPosts - slots.length);
  const nonSeasonalCategories = categories.filter((c) => c !== "seasonal");
  const rotationPool = nonSeasonalCategories.length > 0 && slots.length > 0
    ? [...nonSeasonalCategories, ...categories]
    : categories;

  const freeDays = [];
  for (let d = 0; d <= window.spanDays; d += 1) {
    if (!dayPostCounts.has(d)) freeDays.push(d);
  }
  const seasonalPool = userSuppliedEvents
    ? undatedEvents
    : undatedEvents.length > 0
    ? undatedEvents
    : getSeasonalEventsForMonth(window.monthKey, businessProfile);

  for (let idx = 0; idx < remaining; idx += 1) {
    const category = rotationPool[idx % rotationPool.length];
    const channel = channels[(slots.length + idx) % channels.length];
    const spec = PLATFORM_SPECS[channel] || PLATFORM_SPECS.instagram;

    let dayOffset;
    if (remaining <= freeDays.length && freeDays.length > 0) {
      const freeIdx = Math.min(freeDays.length - 1, Math.floor((idx * freeDays.length) / remaining));
      dayOffset = freeDays[freeIdx];
    } else {
      dayOffset =
        window.spanDays === 0
          ? 0
          : Math.min(window.spanDays, Math.floor((idx * (window.spanDays + 1)) / Math.max(1, remaining)));
    }

    const countOnDay = dayPostCounts.get(dayOffset) || 0;
    const suggestedTime = MONTHLY_POST_TIMES[countOnDay % MONTHLY_POST_TIMES.length];
    dayPostCounts.set(dayOffset, countOnDay + 1);
    const scheduledAt = buildScheduledAt(window.startDate, window.endDate, dayOffset, suggestedTime);

    const built = buildCategoryPostContent({
      category,
      slotCursor,
      monthLabel: window.monthLabel,
      ctx,
      events: seasonalPool,
      promotions,
      offers,
      testimonials,
    });
    const body = formatChannelBody(channel, built.rawBody, built.cta, tone);
    const hashtags = extractKeywords(`${built.title} ${offer} ${MONTHLY_CATEGORIES[category].label}`, spec.maxHashtags);

    slots.push({
      slotIndex: slots.length,
      dayOffset,
      suggestedTime,
      scheduledAt: scheduledAt.toISOString(),
      channel,
      category,
      pillar: MONTHLY_CATEGORIES[category].pillar,
      title: built.title,
      brief: `${MONTHLY_CATEGORIES[category].label} post: ${built.title}. ${built.rawBody}`,
      body,
      hashtags,
      callToAction: built.cta,
      charCount: body.length,
      maxChars: spec.maxChars,
      provider: "template",
      model: "monthly-template-fallback",
    });
  }

  slots.sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());
  slots.forEach((p, idx) => {
    p.slotIndex = idx;
  });

  return slots;
}

function buildFallbackMonthlyPlan({
  name,
  window,
  channels,
  categories,
  totalPosts,
  tone,
  businessProfile,
  events = [],
  promotions = [],
  offers = [],
  testimonials = [],
  prebuiltSlots = null,
}) {
  const suggestedName = String(name || "").trim() || `${window.monthLabel} Content Plan`;
  const posts = (
    prebuiltSlots ||
    buildMonthlySlots({
      window,
      channels,
      categories,
      totalPosts,
      tone,
      businessProfile,
      events,
      promotions,
      offers,
      testimonials,
    })
  ).map(({ brief: _brief, ...rest }) => rest);

  const pillars = categories.map((c) => MONTHLY_CATEGORIES[c].pillar);
  const strategySummary = `${posts.length}-post monthly content plan for ${window.monthLabel} across ${channels.join(", ")}, balancing ${pillars.join(", ").toLowerCase()}.`;

  return {
    name: suggestedName,
    strategySummary,
    contentPillars: pillars,
    posts,
    provider: "template",
    model: "monthly-template-fallback",
  };
}

function summarizeCategories(posts) {
  const counts = { seasonal: 0, promotion: 0, offer: 0, testimonial: 0 };
  for (const post of posts) {
    if (counts[post.category] !== undefined) counts[post.category] += 1;
  }
  return counts;
}

/**
 * Generates a full month of content in one sitting (#16):
 * seasonal & local events, promotions, offers, and testimonial posts.
 */
async function generateMonthlyPlan({
  month,
  name = "",
  channels,
  startDate,
  endDate,
  postsPerWeek = 4,
  totalPosts = null,
  tone,
  categories,
  events = [],
  promotions = [],
  offers = [],
  testimonials = [],
  notes = "",
  businessProfile = null,
  workspaceId = null,
  llmProvider = undefined,
  modelProvider = undefined,
} = {}) {
  if (llmProvider && !llmAdapterRegistry.has(llmProvider)) {
    const err = new Error(
      `Unsupported LLM provider: '${llmProvider}'. Supported: ${llmAdapterRegistry.listProviders().join(", ")}`
    );
    err.status = 400;
    throw err;
  }

  const window = resolveMonthWindow({ month, startDate, endDate });
  const targetCategories = normalizeCategories(categories);
  const profileChannels = Array.isArray(businessProfile?.activeChannels)
    ? businessProfile.activeChannels.map(normalizeChannel).filter(Boolean)
    : [];
  const defaultChannels = profileChannels.length > 0 ? [...new Set(profileChannels)] : ["instagram", "facebook"];
  const targetChannels = normalizeChannels(channels, defaultChannels);
  const targetTotalPosts = computeMonthlyTotalPosts({
    spanDays: window.spanDays,
    postsPerWeek,
    totalPosts,
  });

  const effectiveTone =
    String(tone || "").trim() ||
    (Array.isArray(businessProfile?.tone) && businessProfile.tone[0]) ||
    "friendly";

  const routing = await llmModelRouter.resolveModelSelection({
    workspaceId,
    modelProvider,
    adapterProvider: llmProvider,
  });

  const goalSummary = [
    `Plan a ${window.monthLabel} monthly content calendar (${targetTotalPosts} posts) covering: ${targetCategories.map((c) => MONTHLY_CATEGORIES[c].label).join(", ")}.`,
    events.length ? `Events: ${events.map((e) => `${e.title}${e.date ? ` (${e.date})` : ""}`).join("; ")}.` : "",
    promotions.length ? `Promotions: ${promotions.map((p) => p.title).join("; ")}.` : "",
    offers.length ? `Offers: ${offers.map((o) => o.title).join("; ")}.` : "",
    testimonials.length ? `Testimonials: ${testimonials.map((t) => `"${t.quote}"`).join("; ")}.` : "",
    notes ? `Notes: ${notes}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const truncatedGoal = goalSummary.length > 2000 ? `${goalSummary.slice(0, 1997)}...` : goalSummary;

  // Build deterministic slots first so dates, dated events, channels, and categories
  // remain in the planner's control on both the AI and fallback paths.
  const plannedSlots = buildMonthlySlots({
    window,
    channels: targetChannels,
    categories: targetCategories,
    totalPosts: targetTotalPosts,
    tone: effectiveTone,
    businessProfile,
    events,
    promotions,
    offers,
    testimonials,
  });

  const aiPayload = {
    goal: truncatedGoal,
    name: String(name || "").trim() || `${window.monthLabel} Content Plan`,
    channels: targetChannels,
    categories: targetCategories,
    slots: plannedSlots.map((s) => ({
      slotIndex: s.slotIndex,
      category: s.category,
      pillar: s.pillar,
      channel: s.channel,
      dayOffset: s.dayOffset,
      suggestedTime: s.suggestedTime,
      scheduledAt: s.scheduledAt,
      title: s.title,
      brief: s.brief,
    })),
    events,
    promotions,
    offers,
    testimonials,
    startDate: window.startDate.toISOString(),
    endDate: window.endDate.toISOString(),
    postsPerWeek: Number(postsPerWeek) || 4,
    totalPosts: targetTotalPosts,
    tone: effectiveTone,
    notes: String(notes || "").trim() || undefined,
    modelProvider: routing.modelProvider,
    selectionMode: routing.selectionMode,
    fallbackProviders: routing.fallbackProviders,
    businessProfile: businessProfile
      ? {
          businessType: businessProfile.businessType || "",
          offer: businessProfile.offer || "",
          audience: businessProfile.audience || "",
          location: businessProfile.location || {},
          tone: businessProfile.tone || [],
        }
      : null,
  };

  let planData = null;
  try {
    const adapter = getLlmAdapter(llmProvider);
    if (typeof adapter.generateCampaignPlan === "function") {
      const aiResult = await adapter.generateCampaignPlan(aiPayload);
      if (aiResult && Array.isArray(aiResult.posts) && aiResult.posts.length > 0) {
        const claimedSlots = new Set();
        const normalizedPosts = [];
        let nextUnclaimedIdx = 0;

        for (let idx = 0; idx < Math.min(aiResult.posts.length, plannedSlots.length); idx += 1) {
          const item = aiResult.posts[idx];
          const rawBody = String(item?.body || item?.content?.body || "").trim();
          if (!rawBody) continue;

          // Match to explicit slotIndex if valid & unclaimed, else next unclaimed slot
          let slot = null;
          const requestedIdx = Number(item.slotIndex);
          if (
            Number.isInteger(requestedIdx) &&
            requestedIdx >= 0 &&
            requestedIdx < plannedSlots.length &&
            !claimedSlots.has(requestedIdx)
          ) {
            slot = plannedSlots[requestedIdx];
            claimedSlots.add(requestedIdx);
          } else {
            while (nextUnclaimedIdx < plannedSlots.length && claimedSlots.has(nextUnclaimedIdx)) {
              nextUnclaimedIdx += 1;
            }
            if (nextUnclaimedIdx < plannedSlots.length) {
              slot = plannedSlots[nextUnclaimedIdx];
              claimedSlots.add(nextUnclaimedIdx);
              nextUnclaimedIdx += 1;
            }
          }
          if (!slot) break;

          const normCh = normalizeChannel(item.channel);
          const channel = normCh && targetChannels.includes(normCh) ? normCh : slot.channel;
          const spec = PLATFORM_SPECS[channel] || PLATFORM_SPECS.instagram;

          // Honor explicit item.category if valid in targetCategories; otherwise keep the slot's category
          const rawCategory = String(item.category || "").trim().toLowerCase();
          const pillarMatch = VALID_CATEGORY_IDS.find(
            (id) => MONTHLY_CATEGORIES[id].pillar.toLowerCase() === String(item.pillar || "").trim().toLowerCase()
          );
          const category = targetCategories.includes(rawCategory)
            ? rawCategory
            : pillarMatch && targetCategories.includes(pillarMatch)
            ? pillarMatch
            : slot.category;

          const body = clampText(rawBody, spec.maxChars);
          const rawTags = Array.isArray(item.hashtags) ? item.hashtags : item.content?.hashtags;
          const hashtags = Array.isArray(rawTags) && rawTags.length > 0
            ? rawTags
                .map((t) => String(t).trim())
                .filter(Boolean)
                .map((t) => (t.startsWith("#") ? t : `#${t.replace(/^#+/, "")}`))
                .slice(0, spec.maxHashtags)
            : extractKeywords(body, spec.maxHashtags);

          const pillar = MONTHLY_CATEGORIES[category].pillar;

          normalizedPosts.push({
            slotIndex: slot.slotIndex,
            dayOffset: slot.dayOffset,
            suggestedTime: slot.suggestedTime,
            scheduledAt: slot.scheduledAt,
            channel,
            category,
            pillar,
            title: String(item.title || item.content?.title || slot.title).trim(),
            body,
            hashtags,
            callToAction: String(item.callToAction || slot.callToAction || "").trim(),
            charCount: body.length,
            maxChars: spec.maxChars,
            provider: aiResult.provider || "ai",
            model: aiResult.model || "ai",
          });
        }

        // Fill any remaining unclaimed slots (e.g. if AI returned fewer posts than requested or hit a cap)
        if (normalizedPosts.length > 0 && normalizedPosts.length < plannedSlots.length && aiResult.posts.length >= 30) {
          for (const slot of plannedSlots) {
            if (!claimedSlots.has(slot.slotIndex)) {
              const copy = { ...slot };
              delete copy.brief;
              normalizedPosts.push(copy);
            }
          }
        }

        if (normalizedPosts.length > 0) {
          normalizedPosts.sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());
          normalizedPosts.forEach((p, idx) => {
            p.slotIndex = idx;
          });
          planData = {
            name: String(name || aiResult.name || `${window.monthLabel} Content Plan`).trim(),
            strategySummary: String(
              aiResult.strategySummary || `${normalizedPosts.length}-post monthly plan for ${window.monthLabel}.`
            ).trim(),
            contentPillars: targetCategories.map((c) => MONTHLY_CATEGORIES[c].pillar),
            posts: normalizedPosts,
            provider: aiResult.provider || routing.modelProvider || "ai",
            label: aiResult.label || llmModelRouter.getProviderLabel(aiResult.provider || routing.modelProvider),
            model: aiResult.model || "ai",
            requestedProvider: aiResult.requestedProvider || routing.requestedProvider,
            selectionMode: aiResult.selectionMode || routing.selectionMode,
            fallbackUsed: Boolean(aiResult.fallbackUsed),
            fallbackNotice: aiResult.fallbackNotice || null,
          };
        }
      }
    }
  } catch {
    planData = null;
  }

  if (!planData) {
    const requestedLabel = llmModelRouter.getProviderLabel(routing.requestedProvider);
    planData = {
      ...buildFallbackMonthlyPlan({
        name,
        window,
        channels: targetChannels,
        categories: targetCategories,
        totalPosts: targetTotalPosts,
        tone: effectiveTone,
        businessProfile,
        events,
        promotions,
        offers,
        testimonials,
        prebuiltSlots: plannedSlots,
      }),
      label: "Template Fallback",
      requestedProvider: routing.requestedProvider,
      selectionMode: routing.selectionMode,
      fallbackUsed: true,
      fallbackNotice: `${requestedLabel} was unavailable — using built-in monthly planner fallback.`,
    };
  }

  const auditedPosts = await Promise.all(
    planData.posts.map(async (post) => {
      const guardrails = await guardrailsService.auditDraft({
        content: post.body,
        channel: post.channel,
        mediaUrls: [],
        hashtags: post.hashtags,
        workspaceId,
        profile: businessProfile,
      });
      return {
        ...post,
        guardrails,
      };
    })
  );

  return {
    name: planData.name,
    planType: "monthly",
    month: window.monthKey,
    monthLabel: window.monthLabel,
    goal: truncatedGoal,
    startDate: window.startDate.toISOString(),
    endDate: window.endDate.toISOString(),
    channels: targetChannels,
    tone: effectiveTone,
    postsPerWeek: Math.max(1, Math.min(Number(postsPerWeek) || 4, 14)),
    categories: targetCategories,
    categoryBreakdown: summarizeCategories(auditedPosts),
    strategySummary: planData.strategySummary,
    contentPillars: planData.contentPillars,
    posts: auditedPosts,
    provider: planData.provider,
    label: planData.label || llmModelRouter.getProviderLabel(planData.provider),
    model: planData.model,
    requestedProvider: planData.requestedProvider || routing.requestedProvider,
    selectionMode: planData.selectionMode || routing.selectionMode,
    fallbackUsed: Boolean(planData.fallbackUsed),
    fallbackNotice: planData.fallbackNotice || null,
    nextProvider: routing.nextProvider,
    nextProviderLabel: routing.nextProviderLabel,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  MAX_MONTHLY_POSTS,
  MONTHLY_CATEGORIES,
  VALID_CATEGORY_IDS,
  parseMonthKey,
  getDefaultMonthKey,
  resolveMonthWindow,
  getSeasonalEventsForMonth,
  normalizeCategories,
  computeMonthlyTotalPosts,
  generateMonthlyPlan,
};
