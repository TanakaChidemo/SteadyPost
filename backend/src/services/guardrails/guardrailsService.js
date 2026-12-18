const { checkBannedClaims } = require("./bannedClaimsChecker");
const { checkDisclosures } = require("./disclosuresChecker");
const { checkTone } = require("./toneMatcher");
const { checkTrendSensitivity } = require("./sensitivityFilter");
const { checkImageGuardrails } = require("./imageGuardrails");
const businessProfileModel = require("../../models/businessProfile.model");
const generatedImageModel = require("../../models/generatedImage.model");

/**
 * Audits a draft post content against brand profile (tone match, banned claims, required disclosures).
 * Note: Platform character and format constraints are managed by the omnichannel adaptation service (F03/F05).
 */
async function auditDraft({
  content = "",
  channel = "instagram",
  hashtags = [],
  mediaUrls = [],
  workspaceId = null,
  profile = null,
} = {}) {
  // Resolve business profile if not provided
  let effectiveProfile = profile;
  if (!effectiveProfile && workspaceId) {
    effectiveProfile = await businessProfileModel.findByWorkspaceId(workspaceId);
  }

  const guardrailsConfig = effectiveProfile?.guardrails || {};
  const targetTones = effectiveProfile?.tone?.length ? effectiveProfile.tone : ["professional"];
  const bannedClaims = guardrailsConfig.bannedClaims || [];
  const bannedKeywords = guardrailsConfig.bannedKeywords || [];
  const requiredDisclosures = guardrailsConfig.requiredDisclosures || [];
  const toneStrictness = guardrailsConfig.toneStrictness || "moderate";

  // Combine body content and hashtags so disclosures (#ad) and banned keywords in hashtags are evaluated
  const normalizedHashtags = Array.isArray(hashtags)
    ? hashtags
        .map((t) => String(t || "").trim())
        .filter(Boolean)
        .map((t) => (t.startsWith("#") ? t : `#${t}`))
    : [];
  const fullText = [content, normalizedHashtags.join(" ")].filter(Boolean).join(" ");

  // 1. Banned claims & keywords check
  const bannedCheck = checkBannedClaims({
    text: fullText,
    workspaceBannedClaims: bannedClaims,
    workspaceBannedKeywords: bannedKeywords,
  });

  // 2. Disclosures check
  const disclosuresCheck = checkDisclosures({
    text: fullText,
    workspaceRequiredDisclosures: requiredDisclosures,
  });

  // 3. Tone match check. A post with no text (images only) has no tone to judge.
  const toneCheck = String(content || "").trim()
    ? await checkTone({ content, targetTones, strictness: toneStrictness })
    : { passed: true, score: 1, detectedTone: null, targetTone: targetTones, critique: null, suggestions: [], skipped: true };

  // Aggregate violations
  const violations = [
    ...bannedCheck.violations.map((v) => ({ ...v, category: "banned_claims" })),
    ...disclosuresCheck.missing.map((v) => ({ ...v, category: "missing_disclosures" })),
  ];

  // 4. AI-generated images (F18): each one's prompt goes through the image
  // guardrails again, against the profile as it is now.
  const imagesCheck = await auditGeneratedImages({
    mediaUrls,
    workspaceId: workspaceId || effectiveProfile?.workspaceId || null,
    bannedClaims,
    bannedKeywords,
  });
  for (const image of imagesCheck.items) {
    for (const v of image.violations) {
      violations.push({
        category: "image_guardrails",
        mediaIndex: image.mediaIndex,
        prompt: image.prompt,
        message: `Image ${image.mediaIndex + 1}: ${v.message}`,
      });
    }
  }

  if (!toneCheck.passed) {
    violations.push({
      category: "tone_mismatch",
      message: toneCheck.critique || "Tone does not match the workspace brand profile.",
      suggestions: toneCheck.suggestions,
    });
  }

  const warnings = [];
  const allPassed = violations.length === 0;

  // Compute composite score (0 - 100)
  let score = 100;
  score -= violations.filter((v) => v.category === "banned_claims").length * 35;
  score -= violations.filter((v) => v.category === "missing_disclosures").length * 20;
  score -= violations.filter((v) => v.category === "image_guardrails").length * 35;
  if (!toneCheck.passed) {
    score -= Math.round((1 - (toneCheck.score ?? 0.5)) * 25);
  }
  score = Math.max(0, Math.min(100, score));

  return {
    evaluatedAt: new Date().toISOString(),
    passed: allPassed,
    approvalMandatory: true, // Human-in-the-loop: approval remains mandatory even if guardrails pass!
    score,
    channel,
    bannedClaims: bannedCheck,
    disclosures: disclosuresCheck,
    tone: toneCheck,
    images: imagesCheck,
    violations,
    warnings,
  };
}

/**
 * Re-check the prompts of the AI-generated images among `mediaUrls` (F18).
 * Uploaded photos aren't covered: there's no record of what they show.
 */
async function auditGeneratedImages({ mediaUrls = [], workspaceId = null, bannedClaims = [], bannedKeywords = [] } = {}) {
  const records = await generatedImageModel.findForMediaUrls(workspaceId, mediaUrls);
  const items = records.map((record) => {
    const check = checkImageGuardrails({
      prompt: record.prompt,
      aspectRatio: record.aspectRatio,
      workspaceBannedClaims: bannedClaims,
      workspaceBannedKeywords: bannedKeywords,
    });
    return {
      id: record.id,
      mediaIndex: record.mediaIndex,
      prompt: record.prompt,
      provider: record.provider,
      model: record.model,
      createdAt: record.createdAt,
      passed: check.passed,
      violations: check.violations,
    };
  });
  return {
    checked: items.length,
    passed: items.every((i) => i.passed),
    items,
  };
}

/**
 * Screen a trend candidate before draft generation (#24 dependency).
 */
async function auditTrend({
  topic = "",
  snippet = "",
  workspaceId = null,
  profile = null,
} = {}) {
  let effectiveProfile = profile;
  if (!effectiveProfile && workspaceId) {
    effectiveProfile = await businessProfileModel.findByWorkspaceId(workspaceId);
  }

  const sensitivityLevel = effectiveProfile?.guardrails?.sensitivityLevel || "standard";
  const result = await checkTrendSensitivity({ topic, snippet, sensitivityLevel });

  return {
    evaluatedAt: new Date().toISOString(),
    topic,
    snippet,
    passed: !result.isSensitive,
    isSensitive: result.isSensitive,
    category: result.category,
    confidence: result.confidence,
    reason: result.reason,
  };
}

/**
 * Audit image generation prompt and parameters before calling image provider (#09 dependency).
 */
async function auditImagePrompt({
  prompt = "",
  aspectRatio = "1:1",
  workspaceId = null,
  profile = null,
} = {}) {
  let effectiveProfile = profile;
  if (!effectiveProfile && workspaceId) {
    effectiveProfile = await businessProfileModel.findByWorkspaceId(workspaceId);
  }

  const guardrailsConfig = effectiveProfile?.guardrails || {};
  const bannedClaims = guardrailsConfig.bannedClaims || [];
  const bannedKeywords = guardrailsConfig.bannedKeywords || [];

  return checkImageGuardrails({
    prompt,
    aspectRatio,
    workspaceBannedClaims: bannedClaims,
    workspaceBannedKeywords: bannedKeywords,
  });
}

module.exports = {
  auditDraft,
  auditTrend,
  auditImagePrompt,
  auditGeneratedImages,
};
