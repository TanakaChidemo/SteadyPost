/**
 * How much an opportunity is worth a nudge (F11, #24.3), between 0 and 1:
 *
 *   relevance = trigger weight × business fit × predicted engagement
 *
 * - Trigger weight: the workspace's own weight for that trigger type, which
 *   its feedback moves (below). Starts at 1.
 * - Business fit: how well this kind of moment suits this kind of business.
 * - Predicted engagement: #19's normalised score for the draft (5–99) ÷ 100.
 *   60 is "as well as the business's usual post", but opportunity drafts are
 *   text only, and #19 scores text-only drafts lower: from about 0.41 to
 *   0.60 by channel, most near 0.5, with no history. The thresholds below
 *   are set for that.
 *
 * Only an opportunity at or above the workspace's threshold is sent. The
 * sensitivity level is how strict that filter is: high lets the fewest through.
 *
 * Feedback rule (exact, tested):
 * - "Not relevant": weight = max(0.2, weight × 0.8)
 * - Approved:       weight = min(1, weight + 0.05)
 * - Anything else (skip, snooze, edit, ignore) leaves it alone.
 * Weights are rounded to 4 decimal places.
 */
const { TRIGGERS } = require("./triggers");

const DEFAULT_WEIGHT = 1;
const WEIGHT_FLOOR = 0.2;
const WEIGHT_CEILING = 1;
const NOT_RELEVANT_FACTOR = 0.8;
const APPROVED_STEP = 0.05;

// Minimum relevance to send, by sensitivity. A typical text-only draft (about
// 0.5) for a moment that suits the business (fit 0.7–0.9) scores 0.35–0.45,
// so "medium" sends it. It stops once the owner has twice called that type
// "not relevant" (weight 0.64 → 0.29), and a business-to-business company
// isn't nudged about Valentine's Day (fit 0.4 → 0.2).
const THRESHOLDS = { low: 0.2, medium: 0.3, high: 0.4 };

// Without a prediction, a draft counts as a typical text-only one.
const NEUTRAL_ENGAGEMENT = 0.5;

const round4 = (n) => Math.round(n * 10000) / 10000;

function thresholdFor(sensitivityLevel) {
  return THRESHOLDS[sensitivityLevel] ?? THRESHOLDS.medium;
}

/** The workspace's weight for a trigger type, from its notification settings. */
function weightFor(settings, triggerType) {
  const w = settings?.triggerWeights?.[triggerType];
  return Number.isFinite(w) ? Math.min(WEIGHT_CEILING, Math.max(WEIGHT_FLOOR, w)) : DEFAULT_WEIGHT;
}

/** The weight after one response, by the rule above. */
function nextWeight(weight, response) {
  const w = Number.isFinite(weight) ? weight : DEFAULT_WEIGHT;
  if (response === "not_relevant") return round4(Math.max(WEIGHT_FLOOR, w * NOT_RELEVANT_FACTOR));
  if (response === "approved") return round4(Math.min(WEIGHT_CEILING, w + APPROVED_STEP));
  return round4(w);
}

// Which holidays suit which kind of business. Holiday ids are from holidays.js.
const GIFTING = ["valentines_day", "mothering_sunday", "mothers_day_may", "fathers_day_june", "fathers_day_september",
  "christmas_eve", "christmas_day"];
const FOOD = ["pancake_day", "easter_sunday", "halloween", "us_thanksgiving", "ca_thanksgiving", "gb_bonfire_night"];
const SHOPPING = ["black_friday", "cyber_monday", "boxing_day"];

// Businesses that sell to the public in person or online, from the free-text business type.
const CONSUMER = new RegExp(
  "\\b(bak|caf[eé]|coffee|restaurant|food|kitchen|pizza|bars?\\b|pubs?\\b|florist|flower|salon|barber|beauty|spas?\\b|nail|" +
    "shop|store|boutique|retail|gift|fashion|apparel|cloth|jewel|bookshop|bookstore|toy|pets?\\b|gym|fitness|yoga|hotel|" +
    "b&b|bnb|deli\\b|butcher|grocer|market stall|brew|wine|cake|dessert|sweet|candle|craft|photograph)",
  "i"
);
const BUSINESS_TO_BUSINESS = new RegExp(
  "\\b(saas|software|b2b|agency|consult|accountan|accounting|bookkeep|legal|law firm|solicitor|recruit|it services|" +
    "developer|enterprise|logistics|manufactur|wholesale|marketing)",
  "i"
);

function audienceIn(text) {
  if (CONSUMER.test(text || "")) return "consumer";
  if (BUSINESS_TO_BUSINESS.test(text || "")) return "business";
  return "unknown";
}

/**
 * Who the business sells to. The offer only counts when the type doesn't say:
 * it often names the customers ("POS software for restaurants").
 */
function audienceOf(profile) {
  const byType = audienceIn(profile?.businessType);
  return byType === "unknown" ? audienceIn(profile?.offer) : byType;
}

/** The holiday id from a calendar opportunity's entityId, e.g. "GB:christmas_day" → "christmas_day". */
const holidayId = (opportunity) => String(opportunity?.sourceReference?.entityId || "").split(":").pop();

/**
 * Business fit, 0–1:
 * - Calendar moment: 0.9 for a gifting, food or shopping day and a business
 *   that sells to the public; 0.4 for those days and a business-to-business
 *   one; 0.7 for any other day, or when the business type doesn't say.
 * - Performance spike: 0.9 (a follow-up to the business's own best post).
 * - Posting gap: 0.8.
 * - No channel to post on: 0 (nothing could be published).
 */
function businessFit(opportunity, profile) {
  if (!opportunity?.targetChannel) return 0;
  switch (opportunity.triggerType) {
    case TRIGGERS.CALENDAR: {
      const id = holidayId(opportunity);
      const themed = GIFTING.includes(id) || FOOD.includes(id) || SHOPPING.includes(id);
      if (!themed) return 0.7;
      const audience = audienceOf(profile);
      if (audience === "consumer") return 0.9;
      if (audience === "business") return 0.4;
      return 0.7;
    }
    case TRIGGERS.SPIKE:
      return 0.9;
    case TRIGGERS.GAP:
      return 0.8;
    default:
      return 0.5;
  }
}

/** Predicted engagement, 0–1, from #19's prediction (or neutral without one). */
function engagementOf(prediction) {
  const n = prediction?.normalizedScore;
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n / 100)) : NEUTRAL_ENGAGEMENT;
}

/** The score and its parts. `engagement` defaults to 1, the most a draft could add, for ranking before drafting. */
function relevance({ weight, fit, engagement = 1 }) {
  return { weight: round4(weight), fit: round4(fit), engagement: round4(engagement), score: round4(weight * fit * engagement) };
}

module.exports = {
  DEFAULT_WEIGHT,
  WEIGHT_FLOOR,
  WEIGHT_CEILING,
  NOT_RELEVANT_FACTOR,
  APPROVED_STEP,
  THRESHOLDS,
  NEUTRAL_ENGAGEMENT,
  thresholdFor,
  weightFor,
  nextWeight,
  businessFit,
  engagementOf,
  relevance,
  audienceOf,
};
