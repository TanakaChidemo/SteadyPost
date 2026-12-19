/**
 * Pure presentation helpers for F06 Engagement Prediction.
 */

export const FORMAT_LABELS = {
  text: "Text-only post",
  single_image: "Single image",
  carousel: "Multi-image carousel",
  video: "Short video / Reel",
  gbp_standard: "GBP Update",
  gbp_offer: "GBP Offer",
  gbp_event: "GBP Event",
  gbp_alert: "GBP Alert",
};

export function formatLabel(fmt) {
  return FORMAT_LABELS[fmt] || fmt || "Standard";
}

export function scoreTier(normalizedScore) {
  const score = Number(normalizedScore);
  if (!Number.isFinite(score)) {
    return { label: "Estimate", tone: "neutral" };
  }
  if (score >= 75) return { label: "High potential", tone: "emerald" };
  if (score >= 55) return { label: "Above average", tone: "indigo" };
  if (score >= 40) return { label: "Average", tone: "amber" };
  return { label: "Needs lift", tone: "rose" };
}

export function formatLiftPct(liftPct) {
  const num = Number(liftPct);
  if (!Number.isFinite(num)) return "0%";
  const rounded = Math.round(num * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded}%`;
}

export function formatSlotShort(slot) {
  if (!slot) return "";
  const day = slot.dayLabel ? slot.dayLabel.slice(0, 3) : "";
  return `${day} ${slot.windowLabel || `${String(slot.hour ?? 0).padStart(2, "0")}:00`}`.trim();
}

export function browserTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/**
 * Strips multi-MB inline base64 data: URLs (from uploads or F18 AI images)
 * down to lightweight media-type tokens before calling /predictions/score.
 */
export function compactMediaUrlsForPrediction(mediaUrls) {
  if (!Array.isArray(mediaUrls)) return [];
  return mediaUrls
    .filter(Boolean)
    .map((url) => {
      const s = String(url).trim();
      if (s.toLowerCase().startsWith("data:video/")) return "data:video/inline";
      if (s.toLowerCase().startsWith("data:image/")) return "data:image/inline";
      if (s.toLowerCase().startsWith("data:")) return "data:media/inline";
      return s;
    });
}

/**
 * Summarizes predicted vs. actual engagement on a published post once PostMetrics arrive.
 */
export function predictionVsActualSummary(prediction) {
  if (!prediction || typeof prediction.predictedScore !== "number") return null;

  const predicted = Math.round(prediction.predictedScore * 10) / 10;
  const hasActual = typeof prediction.actualScore === "number";
  const actual = hasActual ? Math.round(prediction.actualScore * 10) / 10 : null;
  const delta = hasActual
    ? Math.round((actual - predicted) * 10) / 10
    : null;

  return {
    modelVersion: prediction.modelVersion || "f06",
    predicted,
    normalizedScore: prediction.normalizedScore ?? null,
    hasActual,
    actual,
    delta,
    deltaLabel:
      delta === null
        ? "Awaiting post metrics"
        : delta > 0
          ? `+${delta} above forecast`
          : delta < 0
            ? `${delta} vs forecast`
            : "On target",
    outperformed: delta !== null && delta >= 0,
  };
}
