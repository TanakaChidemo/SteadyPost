/**
 * Writes an opportunity's draft (F11, #24.3) in the business's brand voice,
 * through the same caption generation the composer uses, for the
 * opportunity's target channel.
 *
 * Only a draft the AI wrote counts. When the AI service is down, generation
 * falls back to a fixed template ("Swipe to see how we build systems that
 * scale!"), which says nothing about the moment, so that's treated as no
 * draft: the opportunity waits and the next run tries again.
 */
const { getLlmAdapter } = require("../llm/llmAdapterRegistry");
const performanceFeedbackService = require("../performanceFeedback.service");
const logger = require("../../config/logger");
const { TRIGGERS } = require("./triggers");

const TEMPLATE_PROVIDERS = new Set(["template", "local", "local-template-fallback"]);

const clean = (text, max = 300) => String(text || "").replace(/\s+/g, " ").trim().slice(0, max);

/** What the post should be about, for the caption prompt. */
function topicFor(opportunity, profile) {
  const snippet = clean(opportunity.sourceReference?.snippet);
  const offer = clean(profile?.offer, 200);
  const about = offer ? ` The business offers: ${offer}.` : "";
  switch (opportunity.triggerType) {
    case TRIGGERS.CALENDAR:
      return `A timely post for an upcoming occasion: ${snippet}. Tie it to what the business offers, naturally, without inventing deals, prices or dates.${about}`;
    case TRIGGERS.SPIKE:
      return `A follow-up to a recent post that did unusually well with the audience: ${snippet}. Build on the same subject with a fresh angle; don't repeat it.${about}`;
    case TRIGGERS.GAP:
      return `A friendly post to keep in touch with followers after a quiet spell. Show something real about the business today; don't apologise for being quiet.${about}`;
    default:
      return `${snippet}${about}`;
  }
}

/**
 * Returns { body, provider, model } for a draft the AI wrote, or null when
 * it couldn't (service down, template fallback, empty answer). Any hashtags
 * stay in the body, where the caption put them.
 */
async function writeDraft(opportunity, { profile, workspaceId }) {
  const platform = opportunity.targetChannel;
  const performanceContext = await performanceFeedbackService
    .buildPerformanceContext(workspaceId, { channel: platform })
    .catch(() => null);

  let result = null;
  try {
    result = await getLlmAdapter().generateCaption({
      topic: topicFor(opportunity, profile),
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
  return { body: caption, provider: result.provider || null, model: result.model || null };
}

module.exports = { writeDraft, topicFor };
