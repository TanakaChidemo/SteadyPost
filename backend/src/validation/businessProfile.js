const { z } = require("zod");

// The only values the onboarding and profile forms offer. Tone feeds the AI
// caption prompt (ai.controller uses tone[0]), so free text isn't accepted.
const TONES = ["professional", "inspiring", "tech-forward", "casual", "authoritative", "bold", "playful"];
const GOALS = ["brand_awareness", "lead_generation", "community_growth", "thought_leadership"];
const CHANNELS = ["facebook", "instagram"];

const text = (max) => z.string().trim().max(max, `Must be ${max} characters or fewer`);
const uniqueList = (values) =>
  z
    .array(z.enum(values))
    .max(values.length)
    .transform((list) => [...new Set(list)]);

const locationSchema = z.object({
  city: text(100).default(""),
  region: text(100).default(""),
  country: text(100).default(""),
  serviceArea: text(200).default(""),
});

function normalizeTelegramHandle(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  return trimmed
    .replace(/^https?:\/\/(t\.me|telegram\.me)\//i, "")
    .replace(/^@+/, "")
    .split(/[/?#]/)[0]
    .trim();
}

const contactSchema = z.object({
  email: z
    .string()
    .trim()
    .max(254, "Email must be 254 characters or fewer")
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Enter a valid contact email")
    .optional(),
  phone: z
    .string()
    .trim()
    .max(30, "Phone number must be 30 characters or fewer")
    .refine((v) => !v || /^[+\d][\d\s().-]{5,28}$/.test(v), "Enter a valid phone number")
    .optional(),
  telegram: z
    .string()
    .trim()
    .max(120, "Telegram username is too long")
    .transform(normalizeTelegramHandle)
    .refine(
      (v) => !v || /^[a-zA-Z0-9_]{5,32}$/.test(v),
      "Telegram username must be 5–32 letters, numbers, or underscores"
    )
    .optional(),
});

// Every field is optional so the same schema validates a partial update
// (PUT /business-profile/profile) and the fields sent when a workspace is
// created with its profile (POST /workspaces). Unknown keys are dropped.
const profileFieldsSchema = z.object({
  name: text(80).optional(),
  businessType: text(80).optional(),
  websiteUrl: text(2048).optional(),
  offer: text(500).optional(),
  audience: text(300).optional(),
  location: locationSchema.optional(),
  contact: contactSchema.optional(),
  tone: uniqueList(TONES).optional(),
  goals: uniqueList(GOALS).optional(),
  activeChannels: uniqueList(CHANNELS).optional(),
  guardrails: z
    .object({
      bannedClaims: z.array(z.string().trim().max(100)).max(50).optional(),
      requiredDisclosures: z.array(z.string().trim().max(100)).max(20).optional(),
      toneStrictness: z.enum(["strict", "moderate", "relaxed"]).optional(),
      bannedKeywords: z.array(z.string().trim().max(50)).max(100).optional(),
      sensitivityLevel: z.enum(["conservative", "standard", "relaxed"]).optional(),
    })
    .optional(),
  // Set by the last step of the onboarding wizard.
  onboardingCompleted: z.literal(true).optional(),
});

module.exports = { TONES, GOALS, CHANNELS, normalizeTelegramHandle, profileFieldsSchema };
