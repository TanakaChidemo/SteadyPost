const crypto = require("crypto");
const { z } = require("zod");
const { normalizeTelegramHandle } = require("../validation/businessProfile");

const MIN_FILL_MS = 1200;
const MAX_TOKEN_AGE_MS = 24 * 60 * 60 * 1000;

function getTokenSecret() {
  return process.env.SMART_LINK_FORM_SECRET || process.env.JWT_ACCESS_SECRET || "steadypost_smartlink_form_secret";
}

/**
 * Strips HTML tags and non-printable ASCII control characters from untrusted
 * public form input before anything downstream stores or processes it.
 */
function sanitizePlainText(input) {
  return String(input || "")
    .replace(/<[^>]*>/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
}

/**
 * Issues a compact HMAC-signed timestamp token bound to a specific SmartLink
 * slug so form submissions can verify the page was actually rendered first
 * and wasn't submitted instantaneously by a scripted bot.
 */
function issueFormToken(shortSlug, issuedAt = Date.now()) {
  const payload = `${shortSlug}.${issuedAt}`;
  const sig = crypto.createHmac("sha256", getTokenSecret()).update(payload).digest("base64url").slice(0, 22);
  return `${issuedAt}.${sig}`;
}

/**
 * Verifies a formToken against the slug and enforces dwell time & expiry.
 * Returns { ok: true } or { ok: false, code, error }.
 */
function verifyFormToken(shortSlug, token, { now = Date.now(), minFillMs = MIN_FILL_MS } = {}) {
  if (!token || typeof token !== "string") {
    return { ok: false, code: "BOT_TOKEN_MISSING", error: "Please reload the page and try submitting again." };
  }
  const parts = token.split(".");
  if (parts.length !== 2) {
    return { ok: false, code: "BOT_TOKEN_INVALID", error: "Invalid form session. Please reload and try again." };
  }
  const [rawTs, providedSig] = parts;
  const issuedAt = Number(rawTs);
  if (!Number.isFinite(issuedAt) || issuedAt <= 0) {
    return { ok: false, code: "BOT_TOKEN_INVALID", error: "Invalid form session. Please reload and try again." };
  }

  const expectedSig = crypto
    .createHmac("sha256", getTokenSecret())
    .update(`${shortSlug}.${issuedAt}`)
    .digest("base64url")
    .slice(0, 22);

  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, code: "BOT_TOKEN_INVALID", error: "Invalid form session. Please reload and try again." };
  }

  const elapsed = now - issuedAt;
  if (elapsed < minFillMs) {
    return {
      ok: false,
      code: "BOT_TOO_FAST",
      error: "Submission was sent too quickly. Please wait a moment and try again.",
    };
  }
  if (elapsed > MAX_TOKEN_AGE_MS) {
    return { ok: false, code: "BOT_TOKEN_EXPIRED", error: "This form expired. Please reload the page and try again." };
  }

  return { ok: true };
}

const publicSubmitSchema = z
  .object({
    contactName: z
      .string({ required_error: "Your name is required" })
      .transform(sanitizePlainText)
      .refine((v) => v.length >= 1, "Your name is required")
      .refine((v) => v.length <= 120, "Name must be 120 characters or fewer"),
    contactMethod: z.enum(["email", "phone", "telegram", "form"]).default("email"),
    contactValue: z
      .string({ required_error: "Contact details are required" })
      .transform(sanitizePlainText)
      .refine((v) => v.length >= 1, "Contact details are required")
      .refine((v) => v.length <= 254, "Contact details are too long"),
    message: z
      .string()
      .optional()
      .default("")
      .transform(sanitizePlainText)
      .refine((v) => v.length <= 2000, "Message must be 2000 characters or fewer"),
    type: z.enum(["inquiry", "order"]).default("inquiry"),
    value: z
      .union([z.number(), z.string(), z.null(), z.undefined()])
      .optional()
      .transform((v) => {
        if (v === null || v === undefined || v === "") return null;
        const num = Number(v);
        return Number.isFinite(num) ? num : NaN;
      })
      .refine((v) => v === null || (Number.isFinite(v) && v >= 0 && v <= 1_000_000_000), {
        message: "Estimated value must be a valid positive number",
      }),
    formToken: z.string().optional(),
    // Honeypot fields — legitimate browsers keep these empty.
    website: z.string().optional().default(""),
    companyFax: z.string().optional().default(""),
  })
  .superRefine((data, ctx) => {
    if (data.contactMethod === "email") {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.contactValue)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["contactValue"],
          message: "Please enter a valid email address",
        });
      }
    } else if (data.contactMethod === "phone") {
      const digits = data.contactValue.replace(/\D/g, "");
      if (!/^[+\d][\d\s().-]{5,28}$/.test(data.contactValue) || digits.length < 7 || digits.length > 18) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["contactValue"],
          message: "Please enter a valid phone number",
        });
      }
    } else if (data.contactMethod === "telegram") {
      const normalized = normalizeTelegramHandle(data.contactValue);
      if (!/^[a-zA-Z0-9_]{5,32}$/.test(normalized)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["contactValue"],
          message: "Please enter a valid Telegram username (5–32 letters, numbers, or underscores)",
        });
      }
    }
  });

const publicActionSchema = z.object({
  action: z.enum(["telegram", "call"]),
  type: z.enum(["inquiry", "order"]).optional().default("inquiry"),
});

/**
 * Validates & sanitizes an untrusted public inquiry/order submission.
 */
function validatePublicSubmission(rawBody, { shortSlug, now = Date.now(), skipDwellCheck = false } = {}) {
  const body = rawBody && typeof rawBody === "object" ? rawBody : {};

  // 1. Honeypot trap (bots blindly fill hidden fields)
  if (String(body.website || "").trim() || String(body.companyFax || "").trim()) {
    return {
      ok: false,
      status: 400,
      code: "BOT_HONEYPOT",
      error: "Submission could not be verified.",
    };
  }

  // 2. Signed form token + minimum dwell time
  const minFillMs = skipDwellCheck ? 0 : MIN_FILL_MS;
  const tokenCheck = verifyFormToken(shortSlug, body.formToken, { now, minFillMs });
  if (!tokenCheck.ok) {
    return {
      ok: false,
      status: 400,
      code: tokenCheck.code,
      error: tokenCheck.error,
    };
  }

  // 3. Strict schema validation + sanitization
  const parsed = publicSubmitSchema.safeParse(body);
  if (!parsed.success) {
    const firstMsg = parsed.error.issues[0]?.message || "Invalid submission";
    return {
      ok: false,
      status: 400,
      code: "VALIDATION_FAILED",
      error: firstMsg,
      details: parsed.error.issues,
    };
  }

  const clean = parsed.data;
  const normalizedContactValue =
    clean.contactMethod === "telegram"
      ? `@${normalizeTelegramHandle(clean.contactValue)}`
      : clean.contactValue;

  return {
    ok: true,
    data: {
      contactName: clean.contactName,
      contactMethod: clean.contactMethod,
      contactValue: normalizedContactValue,
      message: clean.message,
      type: clean.type,
      value: clean.value,
    },
  };
}

module.exports = {
  MIN_FILL_MS,
  MAX_TOKEN_AGE_MS,
  sanitizePlainText,
  issueFormToken,
  verifyFormToken,
  publicActionSchema,
  validatePublicSubmission,
};
