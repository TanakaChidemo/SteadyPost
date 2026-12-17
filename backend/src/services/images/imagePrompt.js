/**
 * Pure helpers for F18 image prompts: suggesting a prompt from a caption, and
 * the pixel size for each aspect ratio. No I/O, so they're easy to test.
 */

// Sizes for each ratio the image guardrails allow. Every side is a multiple of
// 16 and about one megapixel, which FLUX-style models handle well.
const IMAGE_SIZES = {
  "1:1": { width: 1024, height: 1024 },
  "4:5": { width: 896, height: 1120 },
  "16:9": { width: 1344, height: 768 },
  "9:16": { width: 768, height: 1344 },
  "3:2": { width: 1216, height: 816 },
  "2:3": { width: 816, height: 1216 },
};

const MAX_PROMPT_LENGTH = 600;
const STYLE_SUFFIX =
  "Photorealistic social media photo, natural light, sharp focus, no text, no words, no logos.";

function sizeForAspectRatio(aspectRatio) {
  return IMAGE_SIZES[aspectRatio] || IMAGE_SIZES["1:1"];
}

// Emoji and pictographs, which mean nothing to an image model.
const EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]|\u{FE0F}|\u{200D}/gu;

/** The caption with links, hashtags, mentions and emoji taken out. */
function cleanCaption(caption = "") {
  return String(caption || "")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/www\.\S+/gi, " ")
    .replace(/(^|\s)[#@][\p{L}\p{N}_]+/gu, " ")
    .replace(EMOJI_RE, " ")
    .replace(/[*_~`>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The first sentence or two, up to about `max` characters. */
function leadSentences(text, max = 220) {
  if (!text) return "";
  const sentences = text.match(/[^.!?]+[.!?]*/g) || [text];
  let out = "";
  for (const s of sentences) {
    const next = (out + " " + s.trim()).trim();
    if (next.length > max) break;
    out = next;
  }
  if (!out) out = text.slice(0, max).replace(/\s+\S*$/, "");
  return out.replace(/[.!?,;:\s]+$/, "");
}

/** "Cakes and pastries" -> "cakes and pastries", but leaves "BBQ" or "iPhone" alone. */
function lowerFirst(text) {
  if (!text || /^[A-Z]{2}/.test(text) || /^[a-z]/.test(text)) return text;
  return text[0].toLowerCase() + text.slice(1);
}

/**
 * A starting prompt for the composer's image panel, from the post's caption and
 * the business profile. The user can edit it before generating.
 */
function suggestImagePrompt({ caption = "", businessType = "", offer = "" } = {}) {
  const subject = leadSentences(cleanCaption(caption));
  const business = String(businessType || "").trim();
  const what = String(offer || "").trim();

  const parts = [];
  if (subject) {
    parts.push(`${subject}.`);
    if (business) parts.push(`Setting: a ${business.toLowerCase()}.`);
  } else if (business || what) {
    parts.push(
      [business ? `A ${business.toLowerCase()}` : "A small business", what ? `showing ${lowerFirst(leadSentences(cleanCaption(what), 120))}` : ""]
        .filter(Boolean)
        .join(" ") + "."
    );
  } else {
    return "";
  }
  parts.push(STYLE_SUFFIX);
  return parts.join(" ").slice(0, MAX_PROMPT_LENGTH);
}

module.exports = {
  IMAGE_SIZES,
  MAX_PROMPT_LENGTH,
  STYLE_SUFFIX,
  sizeForAspectRatio,
  cleanCaption,
  suggestImagePrompt,
};
