// Helpers for the composer's AI image panel (F18, #09). No React, so they can
// be tested with node --test.

export const ASPECT_RATIOS = [
  { value: "1:1", label: "Square", hint: "1:1, fits every network" },
  { value: "4:5", label: "Portrait", hint: "4:5, best for Instagram" },
  { value: "16:9", label: "Landscape", hint: "16:9, for Facebook, LinkedIn and X" },
  { value: "9:16", label: "Story", hint: "9:16, full screen on phones" },
];

// One image by default: it's quickest, and costs the least on a keyed account.
export const VARIANT_COUNTS = [1, 2, 3, 4];
export const DEFAULT_VARIANT_COUNT = 1;
export const MAX_PROMPT_LENGTH = 600;
// Shortest description the backend accepts (imageGeneration.service MIN_PROMPT_LENGTH).
export const MIN_PROMPT_LENGTH = 3;
// Longest wait for the free image service the panel sits out by itself.
export const MAX_AUTO_WAIT_SECONDS = 90;
// How many times one option waits and tries again before giving up.
export const MAX_IMAGE_ATTEMPTS = 4;

/** Whole seconds left until `until` (a timestamp in ms), never below 0. */
export function secondsLeft(until, now = Date.now()) {
  return Math.max(0, Math.ceil((until - now) / 1000));
}

/** Portrait when the post only goes to Instagram, square otherwise. */
export function defaultAspectRatio(platforms = []) {
  const ids = [...new Set((platforms || []).map((p) => String(p || "").toLowerCase()))];
  return ids.length === 1 && ids[0] === "instagram" ? "4:5" : "1:1";
}

/** CSS aspect-ratio value for a "w:h" ratio. */
export function cssAspectRatio(ratio) {
  const [w, h] = String(ratio || "1:1").split(":").map(Number);
  return w > 0 && h > 0 ? `${w} / ${h}` : "1 / 1";
}

/** Only the generated or uploaded images that are data URLs: the ones the guardrails can trace. */
export function imageDataUrls(mediaUrls = []) {
  return (mediaUrls || []).filter((u) => typeof u === "string" && u.startsWith("data:image/"));
}

/** Empty slots for a new round of `count` variants. */
export function newVariantSlots(count, round = Date.now()) {
  return Array.from({ length: count }, (_, i) => ({ key: `${round}-${i}`, status: "waiting" }));
}

/**
 * What to tell the user when generating failed, and whether to stop the rest
 * of the round: a blocked prompt or a busy service won't do better on the
 * next variant.
 */
export function describeImageError(err) {
  const status = err?.response?.status;
  const data = err?.response?.data || {};
  if (status === 422 && data.code === "GUARDRAILS_BLOCKED") {
    const reasons = (data.guardrails?.violations || []).map((v) => v.message).filter(Boolean);
    return { message: data.error || "This description breaks the brand guardrails.", reasons, stop: true, blocked: true };
  }
  if (status === 429) {
    // The free image service limits how often it makes images and says how
    // long to wait: worth waiting for. Our own per-user limit isn't.
    const wait = Number(data.retryAfterSeconds);
    const retryAfterSeconds =
      data.code === "PROVIDER_RATE_LIMITED" && Number.isFinite(wait) && wait > 0 && wait <= MAX_AUTO_WAIT_SECONDS
        ? Math.ceil(wait)
        : null;
    return {
      message: data.error || "The image service is busy. Wait a moment and try again.",
      reasons: [],
      stop: true,
      blocked: false,
      retryAfterSeconds,
    };
  }
  // A refused key or an empty account won't do better on the next option.
  if (data.code === "PROVIDER_NO_CREDIT" || data.code === "PROVIDER_AUTH") {
    return { message: data.error || "The image service can't make images right now.", reasons: [], stop: true, blocked: false };
  }
  if (status === 400 || status === 403) {
    return { message: data.error || "This image can't be made.", reasons: [], stop: true, blocked: false };
  }
  if (err?.code === "ECONNABORTED") {
    return { message: "The image took too long. Try again.", reasons: [], stop: false, blocked: false };
  }
  return { message: data.error || "Couldn't make this image. Try again.", reasons: [], stop: false, blocked: false };
}

/** The Create button's words for a first round of `count` images. */
export function createLabel(count) {
  return count === 1 ? "Create image" : `Create ${count} images`;
}

/** Whether another image can be attached, and if not, why. */
export function canAttach(mediaUrls = [], url, max = 4) {
  if ((mediaUrls || []).includes(url)) return { ok: false, reason: "already" };
  if ((mediaUrls || []).length >= max) return { ok: false, reason: "full" };
  return { ok: true, reason: null };
}
