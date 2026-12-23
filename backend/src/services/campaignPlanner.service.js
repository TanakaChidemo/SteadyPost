const { getLlmAdapter, llmAdapterRegistry } = require("./llm/llmAdapterRegistry");
const { llmModelRouter } = require("./llm/modelRouter");
const { PLATFORM_SPECS, clampText, extractKeywords } = require("./contentAdaptation.service");
const guardrailsService = require("./guardrails/guardrailsService");
const performanceFeedbackService = require("./performanceFeedback.service");

const ALLOWED_CHANNELS = ["twitter", "linkedin", "instagram", "facebook", "gbp"];
const MAX_GOAL_LENGTH = 2000;
const MAX_CAMPAIGN_POSTS = 30;
const MAX_CAMPAIGN_DAYS = 90;

const DEFAULT_POST_TIMES = ["09:30", "12:30", "17:30"];

const CAMPAIGN_ARC_PHASES = [
  {
    pillar: "Announcement & Hook",
    angle: (goal, ctx) =>
      `Introducing our latest focus: ${goal}.${ctx.offerLine} Here is why it matters for ${ctx.audienceLabel}.`,
    cta: "Tell us what you are most excited to try first!",
  },
  {
    pillar: "Value & Benefits",
    angle: (goal, ctx) =>
      `How ${ctx.offerShort} helps ${ctx.audienceLabel}: we designed this around "${goal}" so you get faster, simpler results without the usual hassle.`,
    cta: "Save this post so you have the highlights handy.",
  },
  {
    pillar: "Behind the Scenes & Proof",
    angle: (goal, ctx) =>
      `Behind the scenes on how we bring "${goal}" to life${ctx.locationSuffix}. Real craft, real results, and feedback from our community shape every detail.`,
    cta: "Have you tried this yet? Share your experience below.",
  },
  {
    pillar: "Direct Offer & CTA",
    angle: (goal, ctx) =>
      `Ready to take the next step? ${goal}.${ctx.offerLine} Reach out or stop by${ctx.locationSuffix} this week to get started.`,
    cta: "Book, message us, or click our link today.",
  },
  {
    pillar: "FAQ & Community",
    angle: (goal, _ctx) =>
      `Quick question we hear often about "${goal}": how do you get started? It takes just a couple of minutes, and our team guides you every step of the way.`,
    cta: "Drop your questions in the comments and we will answer right away.",
  },
  {
    pillar: "Final Reminder",
    angle: (goal, ctx) =>
      `Friendly reminder — there is still time to take advantage of "${goal}"${ctx.locationSuffix}. Don't miss out before this week's window wraps up.`,
    cta: "Reach out today to reserve your spot.",
  },
];

function normalizeChannel(raw) {
  if (!raw || typeof raw !== "string") return null;
  const key = raw.toLowerCase().trim();
  if (key === "google_business" || key === "google") return "gbp";
  if (key === "x") return "twitter";
  return ALLOWED_CHANNELS.includes(key) ? key : null;
}

function normalizeChannels(channels, fallbackChannels = ["instagram", "facebook"]) {
  if (!Array.isArray(channels)) {
    return [...fallbackChannels];
  }
  if (channels.length === 0) {
    const err = new Error("At least one target channel is required");
    err.status = 400;
    throw err;
  }
  const normalized = [...new Set(channels.map(normalizeChannel).filter(Boolean))];
  if (normalized.length === 0) {
    const err = new Error("None of the requested channels are supported");
    err.status = 400;
    throw err;
  }
  return normalized;
}

function resolveDateWindow({ startDate, endDate } = {}) {
  const now = new Date();
  let start;
  if (startDate) {
    start = new Date(startDate);
    if (Number.isNaN(start.getTime())) {
      const err = new Error("Invalid startDate");
      err.status = 400;
      throw err;
    }
  } else {
    // Default: start tomorrow at 09:00 UTC so every planned post is in the future
    start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 9, 0, 0));
  }

  let end;
  if (endDate) {
    end = new Date(endDate);
    if (Number.isNaN(end.getTime())) {
      const err = new Error("Invalid endDate");
      err.status = 400;
      throw err;
    }
    // If caller passed a date-only string (YYYY-MM-DD), treat endDate as inclusive end-of-day UTC
    if (typeof endDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(endDate.trim())) {
      end.setUTCHours(23, 59, 59, 999);
    }
  } else {
    // Default 1-week sprint (7 days inclusive -> +6 days end-of-day)
    end = new Date(start.getTime() + 6 * 24 * 60 * 60 * 1000);
    end.setUTCHours(23, 59, 59, 999);
  }

  if (end.getTime() < start.getTime()) {
    const err = new Error("endDate must be on or after startDate");
    err.status = 400;
    throw err;
  }

  const spanDays = Math.max(0, Math.floor((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)));
  if (spanDays > MAX_CAMPAIGN_DAYS) {
    const err = new Error(`Campaign duration cannot exceed ${MAX_CAMPAIGN_DAYS} days`);
    err.status = 400;
    throw err;
  }

  return { startDate: start, endDate: end, spanDays };
}

function computeTotalPosts({ spanDays, postsPerWeek = 5, totalPosts = null }) {
  if (totalPosts !== null && totalPosts !== undefined) {
    const n = Number(totalPosts);
    if (!Number.isFinite(n) || n < 1) return 1;
    return Math.min(Math.round(n), MAX_CAMPAIGN_POSTS);
  }
  const perWeek = Math.max(1, Math.min(Number(postsPerWeek) || 5, 21));
  const durationDays = Math.max(1, spanDays + 1);
  const computed = Math.round((perWeek * durationDays) / 7);
  return Math.max(1, Math.min(computed, MAX_CAMPAIGN_POSTS));
}

function buildScheduledAt(startDate, endDate, dayOffset, suggestedTime = "09:30") {
  const [hoursStr, minutesStr] = String(suggestedTime || "09:30").split(":");
  const hours = Number.isFinite(Number(hoursStr)) ? Math.max(0, Math.min(23, Number(hoursStr))) : 9;
  const minutes = Number.isFinite(Number(minutesStr)) ? Math.max(0, Math.min(59, Number(minutesStr))) : 30;

  const base = new Date(
    Date.UTC(
      startDate.getUTCFullYear(),
      startDate.getUTCMonth(),
      startDate.getUTCDate() + Math.max(0, dayOffset),
      hours,
      minutes,
      0,
      0
    )
  );

  if (base.getTime() < startDate.getTime()) return new Date(startDate.getTime());
  if (base.getTime() > endDate.getTime()) return new Date(endDate.getTime());
  return base;
}

function formatChannelBody(channel, text, cta, tone) {
  const spec = PLATFORM_SPECS[channel] || PLATFORM_SPECS.instagram;
  const clean = String(text || "").trim();
  const cleanCta = String(cta || "").trim();

  if (channel === "twitter") {
    const prefix = tone === "professional" || tone === "authoritative" ? "💡 " : "✨ ";
    return clampText(`${prefix}${clean}`, spec.maxChars);
  }
  if (channel === "linkedin") {
    return clampText(cleanCta ? `${clean}\n\n${cleanCta}` : clean, spec.maxChars);
  }
  if (channel === "instagram") {
    return clampText(cleanCta ? `✨ ${clean}\n\n${cleanCta}` : `✨ ${clean}`, spec.maxChars);
  }
  if (channel === "facebook") {
    return clampText(cleanCta ? `${clean}\n\n${cleanCta}` : clean, spec.maxChars);
  }
  if (channel === "gbp") {
    return clampText(cleanCta ? `${clean}\n\n${cleanCta}` : `${clean}\n\nVisit or contact us today!`, spec.maxChars);
  }
  return clampText(clean, spec.maxChars);
}

function buildFallbackCampaignPlan({
  goal,
  name,
  channels,
  startDate,
  endDate,
  spanDays,
  totalPosts,
  tone,
  businessProfile,
}) {
  const offer = String(businessProfile?.offer || "").trim();
  const audience = String(businessProfile?.audience || "").trim();
  const city = String(businessProfile?.location?.city || "").trim();
  const ctx = {
    offerLine: offer ? ` Built around ${offer}.` : "",
    offerShort: offer || "our offering",
    audienceLabel: audience || "our customers",
    locationSuffix: city ? ` in ${city}` : "",
  };

  const suggestedName =
    String(name || "").trim() ||
    (goal.length <= 52 ? goal : `${goal.slice(0, 49).trimEnd()}...`);

  const pillars = CAMPAIGN_ARC_PHASES.slice(0, Math.min(4, Math.max(2, totalPosts))).map((p) => p.pillar);
  const strategyParts = [`${totalPosts}-post multi-channel campaign built to: ${goal}.`];
  if (audience) strategyParts.push(`Focused on ${audience}.`);
  if (offer) strategyParts.push(`Highlights ${offer}.`);
  strategyParts.push(`Distributes posts across ${channels.join(", ")} from awareness to direct action.`);

  const posts = [];
  for (let idx = 0; idx < totalPosts; idx += 1) {
    const phase = CAMPAIGN_ARC_PHASES[idx % CAMPAIGN_ARC_PHASES.length];
    const channel = channels[idx % channels.length];
    const spec = PLATFORM_SPECS[channel] || PLATFORM_SPECS.instagram;
    const dayOffset =
      totalPosts === 1 || spanDays === 0 ? 0 : Math.round((idx * spanDays) / (totalPosts - 1));
    const suggestedTime = DEFAULT_POST_TIMES[idx % DEFAULT_POST_TIMES.length];
    const scheduledAt = buildScheduledAt(startDate, endDate, dayOffset, suggestedTime);

    const rawBody = phase.angle(goal, ctx);
    const body = formatChannelBody(channel, rawBody, phase.cta, tone);
    const hashtags = extractKeywords(`${goal} ${offer} ${phase.pillar}`, spec.maxHashtags);

    posts.push({
      slotIndex: idx,
      dayOffset,
      suggestedTime,
      scheduledAt: scheduledAt.toISOString(),
      channel,
      pillar: phase.pillar,
      title: `${phase.pillar}: ${suggestedName.slice(0, 40)}`,
      body,
      hashtags,
      callToAction: phase.cta,
      charCount: body.length,
      maxChars: spec.maxChars,
      provider: "template",
      model: "template-fallback",
    });
  }

  return {
    name: suggestedName,
    strategySummary: strategyParts.join(" "),
    contentPillars: pillars,
    posts,
    provider: "template",
    model: "template-fallback",
  };
}

/**
 * Generate a goal-based multi-post, multi-channel campaign plan (F02, #14).
 * Uses the registered LLM adapter first and falls back to a deterministic multi-phase
 * campaign planner when the AI service is offline or returns invalid output.
 */
async function generateCampaignPlan({
  goal,
  name = "",
  channels,
  startDate,
  endDate,
  postsPerWeek = 5,
  totalPosts = null,
  tone,
  notes = "",
  businessProfile = null,
  workspaceId = null,
  llmProvider = undefined,
  modelProvider = undefined,
  usePerformanceFeedback = true,
}) {
  const cleanGoal = String(goal || "").trim();
  if (!cleanGoal) {
    const err = new Error("Campaign goal is required");
    err.status = 400;
    throw err;
  }
  if (cleanGoal.length > MAX_GOAL_LENGTH) {
    const err = new Error(`Campaign goal cannot exceed ${MAX_GOAL_LENGTH} characters`);
    err.status = 400;
    throw err;
  }

  if (llmProvider && !llmAdapterRegistry.has(llmProvider)) {
    const err = new Error(
      `Unsupported LLM provider: '${llmProvider}'. Supported: ${llmAdapterRegistry.listProviders().join(", ")}`
    );
    err.status = 400;
    throw err;
  }

  const profileChannels = Array.isArray(businessProfile?.activeChannels)
    ? businessProfile.activeChannels.map(normalizeChannel).filter(Boolean)
    : [];
  const defaultChannels = profileChannels.length > 0 ? [...new Set(profileChannels)] : ["instagram", "facebook"];
  const targetChannels = normalizeChannels(channels, defaultChannels);
  const window = resolveDateWindow({ startDate, endDate });
  const targetTotalPosts = computeTotalPosts({
    spanDays: window.spanDays,
    postsPerWeek,
    totalPosts,
  });

  const effectiveTone =
    String(tone || "").trim() ||
    (Array.isArray(businessProfile?.tone) && businessProfile.tone[0]) ||
    "professional";

  const [routing, performanceContext] = await Promise.all([
    llmModelRouter.resolveModelSelection({
      workspaceId,
      modelProvider,
      adapterProvider: llmProvider,
    }),
    workspaceId && usePerformanceFeedback !== false
      ? performanceFeedbackService
          .buildPerChannelPerformanceContext(workspaceId, targetChannels)
          .catch(() => null)
      : Promise.resolve(null),
  ]);

  const aiPayload = {
    goal: cleanGoal,
    name: String(name || "").trim() || undefined,
    channels: targetChannels,
    startDate: window.startDate.toISOString(),
    endDate: window.endDate.toISOString(),
    postsPerWeek: Number(postsPerWeek) || 5,
    totalPosts: targetTotalPosts,
    tone: effectiveTone,
    notes: String(notes || "").trim() || undefined,
    modelProvider: routing.modelProvider,
    selectionMode: routing.selectionMode,
    fallbackProviders: routing.fallbackProviders,
    performanceContext: performanceContext?.hasData ? performanceContext : null,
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
        const normalizedPosts = [];
        for (let idx = 0; idx < Math.min(aiResult.posts.length, MAX_CAMPAIGN_POSTS); idx += 1) {
          const item = aiResult.posts[idx];
          const rawBody = String(item?.body || item?.content?.body || "").trim();
          if (!rawBody) continue;

          const normCh = normalizeChannel(item.channel);
          const channel = normCh && targetChannels.includes(normCh)
            ? normCh
            : targetChannels[idx % targetChannels.length];
          const spec = PLATFORM_SPECS[channel] || PLATFORM_SPECS.instagram;

          let dayOffset = Number(item.dayOffset);
          if (!Number.isFinite(dayOffset)) {
            dayOffset =
              targetTotalPosts === 1 || window.spanDays === 0
                ? 0
                : Math.round((idx * window.spanDays) / Math.max(1, targetTotalPosts - 1));
          }
          dayOffset = Math.max(0, Math.min(Math.round(dayOffset), window.spanDays));

          const suggestedTime = item.suggestedTime || DEFAULT_POST_TIMES[idx % DEFAULT_POST_TIMES.length];
          let scheduledAt;
          if (item.scheduledAt && !Number.isNaN(new Date(item.scheduledAt).getTime())) {
            const d = new Date(item.scheduledAt);
            if (d.getTime() < window.startDate.getTime()) scheduledAt = new Date(window.startDate.getTime());
            else if (d.getTime() > window.endDate.getTime()) scheduledAt = new Date(window.endDate.getTime());
            else scheduledAt = d;
          } else {
            scheduledAt = buildScheduledAt(window.startDate, window.endDate, dayOffset, suggestedTime);
          }

          const body = clampText(rawBody, spec.maxChars);
          const rawTags = Array.isArray(item.hashtags) ? item.hashtags : item.content?.hashtags;
          const hashtags = Array.isArray(rawTags) && rawTags.length > 0
            ? rawTags
                .map((t) => String(t).trim())
                .filter(Boolean)
                .map((t) => (t.startsWith("#") ? t : `#${t.replace(/^#+/, "")}`))
                .slice(0, spec.maxHashtags)
            : extractKeywords(body, spec.maxHashtags);

          const pillar = String(
            item.pillar || CAMPAIGN_ARC_PHASES[idx % CAMPAIGN_ARC_PHASES.length].pillar
          ).trim();

          normalizedPosts.push({
            slotIndex: normalizedPosts.length,
            dayOffset,
            suggestedTime,
            scheduledAt: scheduledAt.toISOString(),
            channel,
            pillar,
            title: String(item.title || item.content?.title || `${pillar} (${channel.toUpperCase()})`).trim(),
            body,
            hashtags,
            callToAction: String(item.callToAction || "").trim(),
            charCount: body.length,
            maxChars: spec.maxChars,
            provider: aiResult.provider || "ai",
            model: aiResult.model || "ai",
          });
        }

        if (normalizedPosts.length > 0) {
          normalizedPosts.sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());
          normalizedPosts.forEach((p, idx) => {
            p.slotIndex = idx;
          });
          planData = {
            name: String(name || aiResult.name || cleanGoal.slice(0, 52)).trim(),
            strategySummary: String(
              aiResult.strategySummary ||
                `Multi-channel campaign designed around: ${cleanGoal}.`
            ).trim(),
            contentPillars:
              Array.isArray(aiResult.contentPillars) && aiResult.contentPillars.length > 0
                ? aiResult.contentPillars.map((p) => String(p).trim()).filter(Boolean).slice(0, 6)
                : [...new Set(normalizedPosts.map((p) => p.pillar))].slice(0, 4),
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
      ...buildFallbackCampaignPlan({
        goal: cleanGoal,
        name,
        channels: targetChannels,
        startDate: window.startDate,
        endDate: window.endDate,
        spanDays: window.spanDays,
        totalPosts: targetTotalPosts,
        tone: effectiveTone,
        businessProfile,
      }),
      label: "Template Fallback",
      requestedProvider: routing.requestedProvider,
      selectionMode: routing.selectionMode,
      fallbackUsed: true,
      fallbackNotice: `${requestedLabel} was unavailable — using built-in campaign planner fallback.`,
    };
  }

  // Run F09 brand guardrails audit on every planned post so issues surface immediately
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
    goal: cleanGoal,
    startDate: window.startDate.toISOString(),
    endDate: window.endDate.toISOString(),
    channels: targetChannels,
    tone: effectiveTone,
    postsPerWeek: Math.max(1, Math.min(Number(postsPerWeek) || 5, 21)),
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
    feedbackApplied: Boolean(performanceContext?.hasData),
    feedbackSampleCount: performanceContext?.sampleCount || 0,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  ALLOWED_CHANNELS,
  MAX_GOAL_LENGTH,
  MAX_CAMPAIGN_POSTS,
  MAX_CAMPAIGN_DAYS,
  DEFAULT_POST_TIMES,
  normalizeChannel,
  normalizeChannels,
  resolveDateWindow,
  computeTotalPosts,
  buildScheduledAt,
  formatChannelBody,
  generateCampaignPlan,
};
