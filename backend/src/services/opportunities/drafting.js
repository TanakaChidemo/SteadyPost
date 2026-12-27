/**
 * Writes an opportunity's draft (F11, #24.3) in the business's brand voice,
 * through the same caption generation the composer uses, for the
 * opportunity's target channel.
 *
 * Only a draft the AI wrote counts. When the AI service is down, generation
 * falls back to a fixed template ("Swipe to see how we build systems that
 * scale!"), which says nothing about the moment, so that's treated as no
 * draft: the opportunity waits and the next run tries again. So is a
 * caption longer than the channel allows (X's 280 characters): publishing
 * would cut it off mid-sentence after a one-tap approval.
 */
const { getLlmAdapter } = require("../llm/llmAdapterRegistry");
const performanceFeedbackService = require("../performanceFeedback.service");
const { PLATFORM_SPECS } = require("../contentAdaptation.service");
const { normalizeChannelFilter } = require("../prediction/channelNormalizer");
const { Post } = require("../../models/post.model");
const logger = require("../../config/logger");
const { TRIGGERS } = require("./triggers");

const TEMPLATE_PROVIDERS = new Set(["template", "local", "local-template-fallback"]);

const clean = (text, max = 300) => String(text || "").replace(/\s+/g, " ").trim().slice(0, max);

/** "Christmas Day, 2026-12-25 (in 5 days)" → { name: "Christmas Day", date: "25 December 2026" }. */
function occasionOf(snippet) {
  const match = /^(.+?), (\d{4})-(\d{2})-(\d{2})\b/.exec(String(snippet || ""));
  if (!match) return { name: clean(snippet, 80), date: null };
  const [, name, y, m, d] = match;
  const date = new Date(Date.UTC(+y, +m - 1, +d)).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return { name: clean(name, 80), date };
}

/**
 * What the post should be about, for the caption prompt. Only what's fit to
 * publish goes in: never the trigger's own wording ("in 5 days", "scored 40
 * against a typical 10"), since the post may go out days later and is public.
 * `sourcePost` is the spiking post, for a performance spike.
 */
function topicFor(opportunity, profile, { sourcePost = null } = {}) {
  const offer = clean(profile?.offer, 200);
  const about = offer ? ` The business offers: ${offer}.` : "";
  const noCountdown = " Don't say how many days away it is: the post may go out on a different day.";
  switch (opportunity.triggerType) {
    case TRIGGERS.CALENDAR: {
      const { name, date } = occasionOf(opportunity.sourceReference?.snippet);
      return `A timely post for ${name}${date ? ` (${date})` : ""}. Tie it to what the business offers, naturally, without inventing deals, prices or opening hours.${noCountdown}${about}`;
    }
    case TRIGGERS.SPIKE: {
      const earlier = clean(`${sourcePost?.content?.title && sourcePost.content.title !== "Untitled Post" ? sourcePost.content.title : ""} ${sourcePost?.content?.body || ""}`, 500);
      const subject = earlier ? `: "${earlier}"` : "";
      return `A follow-up to a recent post that went down well with followers${subject}. Build on the same subject with a fresh angle; don't repeat it, and don't mention numbers or how well it did.${about}`;
    }
    case TRIGGERS.GAP:
      return `A friendly post to keep in touch with followers after a quiet spell. Show something real about the business today; don't apologise for being quiet.${about}`;
    default:
      return `A post about something timely for the business.${about}`;
  }
}

/**
 * Returns { body, provider, model } for a draft the AI wrote, or null when
 * it couldn't (service down, template fallback, empty answer). Any hashtags
 * stay in the body, where the caption put them.
 */
async function writeDraft(opportunity, { profile, workspaceId }) {
  const platform = normalizeChannelFilter(opportunity.targetChannel); // "google_business" → "gbp", as PLATFORM_SPECS has it
  const performanceContext = await performanceFeedbackService
    .buildPerformanceContext(workspaceId, { channel: platform })
    .catch(() => null);

  const sourcePost =
    opportunity.triggerType === TRIGGERS.SPIKE && opportunity.sourceReference?.entityId
      ? await Post.findOne({ _id: opportunity.sourceReference.entityId, workspaceId }, { content: 1 }).lean()
      : null;

  let result = null;
  try {
    result = await getLlmAdapter().generateCaption({
      topic: topicFor(opportunity, profile, { sourcePost }),
      platform,
      tone: profile?.tone?.[0] || "casual",
      businessProfile: profile
        ? { businessType: profile.businessType, offer: profile.offer, audience: profile.audience, tone: profile.tone }
        : null,
      performanceContext: performanceContext?.hasData ? performanceContext : null,
      workspaceId,
    });
  } catch (err) {
    logger.warn({ err: err.message, workspaceId, opportunityId: opportunity.id }, "Opportunity draft generation failed");
    return null;
  }

  const caption = String(result?.caption || "").trim();
  if (!caption || TEMPLATE_PROVIDERS.has(result?.provider) || TEMPLATE_PROVIDERS.has(result?.model)) return null;
  const maxChars = PLATFORM_SPECS[platform]?.maxChars;
  if (maxChars && caption.length > maxChars) {
    logger.info({ workspaceId, opportunityId: opportunity.id, platform, length: caption.length }, "Opportunity draft too long for its channel");
    return null;
  }
  return { body: caption, provider: result.provider || null, model: result.model || null };
}

module.exports = { writeDraft, topicFor, occasionOf };
