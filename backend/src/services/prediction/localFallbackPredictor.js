const { normalizeChannel } = require("./channelNormalizer");

const LOCAL_FALLBACK_MODEL_VERSION = "f06-local-fallback-v1";
const FEATURE_SCHEMA_VERSION = "f06-features-v1";

const CHANNEL_BASELINES = {
  instagram: 65,
  facebook: 50,
  twitter: 40,
  linkedin: 55,
  gbp: 35,
};

const CHANNEL_IDEAL_LENGTH = {
  instagram: [80, 350],
  facebook: [60, 280],
  twitter: [70, 240],
  linkedin: [150, 900],
  gbp: [100, 500],
};

const FORMAT_PRIORS = {
  instagram: { text: 0.72, single_image: 1.0, carousel: 1.18, video: 1.15 },
  facebook: { text: 0.85, single_image: 1.04, carousel: 1.1, video: 1.14 },
  twitter: { text: 0.94, single_image: 1.08, carousel: 1.1, video: 1.12 },
  linkedin: { text: 0.92, single_image: 1.05, carousel: 1.18, video: 1.08 },
  gbp: { gbp_standard: 0.96, gbp_offer: 1.22, gbp_event: 1.14, gbp_alert: 0.9 },
};

const FORMAT_LABELS = {
  text: "Text-only post",
  single_image: "Single image post",
  carousel: "Multi-image carousel",
  video: "Short video / Reel",
  gbp_standard: "GBP Update (Standard)",
  gbp_offer: "GBP Promotional Offer",
  gbp_event: "GBP Local Event",
  gbp_alert: "GBP Alert Notice",
};

const DAY_LABELS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

const WEEKDAY_TO_INDEX = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

const DEFAULT_SLOTS_BY_CHANNEL = {
  instagram: [
    { dayOfWeek: 2, hour: 12, lift: 18 },
    { dayOfWeek: 3, hour: 18, lift: 15 },
    { dayOfWeek: 1, hour: 12, lift: 12 },
  ],
  facebook: [
    { dayOfWeek: 2, hour: 12, lift: 16 },
    { dayOfWeek: 3, hour: 10, lift: 13 },
    { dayOfWeek: 4, hour: 12, lift: 10 },
  ],
  twitter: [
    { dayOfWeek: 2, hour: 10, lift: 15 },
    { dayOfWeek: 1, hour: 10, lift: 12 },
    { dayOfWeek: 3, hour: 12, lift: 9 },
  ],
  linkedin: [
    { dayOfWeek: 2, hour: 10, lift: 22 },
    { dayOfWeek: 1, hour: 8, lift: 18 },
    { dayOfWeek: 3, hour: 10, lift: 15 },
  ],
  gbp: [
    { dayOfWeek: 4, hour: 12, lift: 19 },
    { dayOfWeek: 3, hour: 12, lift: 14 },
    { dayOfWeek: 5, hour: 10, lift: 11 },
  ],
};

function resolveValidTimezone(timeZone) {
  const candidate = String(timeZone || "UTC").trim() || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch {
    return "UTC";
  }
}

/**
 * Extracts local wall-clock parts in the given IANA timezone using Intl,
 * matching Python's ZoneInfo semantics (0=Monday .. 6=Sunday).
 */
function getLocalDateParts(date, timeZone = "UTC") {
  const tz = resolveValidTimezone(timeZone);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((p) => [p.type, p.value])
  );
  const hour = Number(parts.hour) % 24;
  return {
    timeZone: tz,
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour,
    minute: Number(parts.minute),
    second: Number(parts.second),
    dayOfWeek: WEEKDAY_TO_INDEX[parts.weekday] ?? ((date.getUTCDay() + 6) % 7),
  };
}

/**
 * Converts a local wall-clock date/time in `timeZone` to a UTC Date via
 * two-pass Intl offset resolution (handles DST transitions accurately).
 */
function zonedWallTimeToUtc({ year, month, day, hour, minute = 0, second = 0 }, timeZone = "UTC") {
  const tz = resolveValidTimezone(timeZone);
  // Normalize calendar overflow (e.g. day = 33) via Date.UTC
  const normalized = new Date(Date.UTC(year, month - 1, day, hour, minute, second, 0));
  const targetAsUtc = normalized.getTime();

  let utcMs = targetAsUtc;
  for (let pass = 0; pass < 2; pass++) {
    const observed = getLocalDateParts(new Date(utcMs), tz);
    const observedAsUtc = Date.UTC(
      observed.year,
      observed.month - 1,
      observed.day,
      observed.hour,
      observed.minute,
      observed.second,
      0
    );
    const offsetMs = observedAsUtc - utcMs;
    utcMs = targetAsUtc - offsetMs;
  }
  return new Date(utcMs);
}

function isVideoUrl(url) {
  const s = String(url || "").trim().toLowerCase();
  return s.startsWith("data:video/") || /\.(mp4|mov|webm|m4v|avi)(\?.*)?$/i.test(s);
}

function inferFormat(channel, mediaUrls = [], gbpOptions = {}) {
  if (channel === "gbp") {
    const topic = String(gbpOptions?.topicType || "STANDARD").trim().toUpperCase();
    const map = {
      STANDARD: "gbp_standard",
      OFFER: "gbp_offer",
      EVENT: "gbp_event",
      ALERT: "gbp_alert",
    };
    return map[topic] || "gbp_standard";
  }
  const urls = Array.isArray(mediaUrls) ? mediaUrls.filter(Boolean) : [];
  if (urls.length === 0) return "text";
  if (urls.some(isVideoUrl)) return "video";
  if (urls.length >= 2) return "carousel";
  return "single_image";
}

function nextOccurrenceIso(dayOfWeek, hour, refDate, timeZone = "UTC") {
  const base = refDate instanceof Date && !Number.isNaN(refDate.getTime()) ? new Date(refDate) : new Date();
  const tz = resolveValidTimezone(timeZone);
  const localRef = getLocalDateParts(base, tz);
  const daysAhead = (dayOfWeek - localRef.dayOfWeek + 7) % 7;

  let candidate = zonedWallTimeToUtc(
    {
      year: localRef.year,
      month: localRef.month,
      day: localRef.day + daysAhead,
      hour,
      minute: 0,
      second: 0,
    },
    tz
  );

  if (candidate.getTime() <= base.getTime() + 15 * 60 * 1000) {
    candidate = zonedWallTimeToUtc(
      {
        year: localRef.year,
        month: localRef.month,
        day: localRef.day + daysAhead + 7,
        hour,
        minute: 0,
        second: 0,
      },
      tz
    );
  }
  return candidate.toISOString();
}

function normalizeScore(predictedScore, baselineScore) {
  const base = Math.max(Number(baselineScore) || 1, 1);
  const ratio = Math.max(Number(predictedScore) / base, 0.05);
  const scaled = 60 + 45 * Math.log(ratio);
  return Math.max(5, Math.min(99, Math.round(scaled)));
}

/**
 * Deterministic local fallback predictor when Python AI service is unreachable.
 */
function predictEngagementLocally({
  draft = {},
  channel,
  scheduledAt = null,
  timezone = "UTC",
  history = [],
  referenceTime = null,
  includeRecommendations = true,
} = {}) {
  const ch = normalizeChannel(channel || draft.channel);
  const tz = resolveValidTimezone(timezone);
  const body = String(draft.body ?? draft.content?.body ?? "").trim();
  const mediaUrls = draft.mediaUrls ?? draft.content?.mediaUrls ?? [];
  const hashtags = draft.hashtags ?? draft.content?.hashtags ?? [];
  const gbpOptions = draft.gbpOptions || draft.aiMetadata?.gbpOptions || {};

  const now = new Date();
  const explicitRef = referenceTime ? new Date(referenceTime) : null;
  const schedDate = scheduledAt ? new Date(scheduledAt) : null;
  const hasValidExplicitRef = explicitRef && !Number.isNaN(explicitRef.getTime());
  const hasValidSched = schedDate && !Number.isNaN(schedDate.getTime());

  const historyCutoff = hasValidExplicitRef
    ? explicitRef
    : hasValidSched && schedDate.getTime() > now.getTime()
      ? schedDate
      : now;
  const slotRefDate = hasValidExplicitRef ? explicitRef : now;
  const featureDate = hasValidSched ? schedDate : historyCutoff;

  const pastHistory = (Array.isArray(history) ? history : []).filter((h) => {
    const t = new Date(h.publishedAt || h.scheduledAt || 0).getTime();
    return Number.isFinite(t) && t > 0 && t < historyCutoff.getTime() && typeof h.actualScore === "number";
  });

  const sameCh = pastHistory.filter((h) => normalizeChannel(h.channel) === ch);
  const baseList = sameCh.length >= 3 ? sameCh : pastHistory;
  const baselineScore =
    baseList.length > 0
      ? Math.round((baseList.reduce((acc, h) => acc + h.actualScore, 0) / baseList.length) * 100) / 100
      : CHANNEL_BASELINES[ch];

  const charCount = body.length;
  const words = body.match(/[A-Za-z0-9']+/g) || [];
  const inlineTags = body.match(/(^|\s)#([A-Za-z0-9_]+)/g) || [];
  const hashtagCount = new Set([
    ...(Array.isArray(hashtags) ? hashtags.map((t) => String(t).replace(/^#/, "").toLowerCase()) : []),
    ...inlineTags.map((t) => t.trim().replace(/^#/, "").toLowerCase()),
  ]).size;

  const [minLen, maxLen] = CHANNEL_IDEAL_LENGTH[ch];
  const lengthFitScore =
    charCount === 0
      ? 0.1
      : charCount >= minLen && charCount <= maxLen
        ? 1.0
        : Math.round(Math.exp(-Math.min(Math.abs(charCount - minLen), Math.abs(charCount - maxLen)) / 140) * 10000) /
          10000;

  const hasQuestion = body.includes("?") ? 1 : 0;
  const hasCta = /\b(book|order|shop|visit|click|learn more|sign up|call|dm|comment|share|save|link in bio|reserve|claim|try)\b/i.test(
    body
  )
    ? 1
    : 0;
  const fmt = inferFormat(ch, mediaUrls, gbpOptions);
  const fmtMult = (FORMAT_PRIORS[ch] && FORMAT_PRIORS[ch][fmt]) || 1.0;

  const localFeatureParts = getLocalDateParts(featureDate, tz);

  const mult = Math.max(
    0.4,
    Math.min(
      2.1,
      fmtMult * (1 + (lengthFitScore - 0.7) * 0.2 + (hasQuestion ? 0.08 : 0) + (hasCta ? 0.1 : -0.02))
    )
  );
  const predictedScore = Math.round(Math.max(baselineScore * mult, 1) * 100) / 100;
  const expectedLiftPct = Math.round(((predictedScore - Math.max(baselineScore, 1)) / Math.max(baselineScore, 1)) * 1000) / 10;

  const featureSnapshot = {
    featureSchemaVersion: FEATURE_SCHEMA_VERSION,
    channel: ch,
    format: fmt,
    charCount,
    wordCount: words.length,
    hashtagCount,
    hasQuestion,
    hasCta,
    lengthFitScore,
    mediaCount: Array.isArray(mediaUrls) ? mediaUrls.filter(Boolean).length : 0,
    dayOfWeek: localFeatureParts.dayOfWeek,
    hourOfDay: localFeatureParts.hour,
    isWeekend: localFeatureParts.dayOfWeek >= 5 ? 1 : 0,
    timezone: tz,
    channelHistoricalMean: baseList.length > 0 ? baselineScore : null,
  };

  const drivers = [
    {
      factor: "format",
      impact: fmtMult >= 1 ? "positive" : "negative",
      deltaPct: Math.round((fmtMult - 1) * 1000) / 10,
      message: `${FORMAT_LABELS[fmt] || fmt} format for ${ch}`,
    },
    ...(hasCta
      ? [{ factor: "cta", impact: "positive", deltaPct: 10.0, message: "Clear call-to-action encourages clicks and replies" }]
      : [{ factor: "cta", impact: "negative", deltaPct: -2.0, message: "Adding a clear call-to-action can lift responses" }]),
    ...(hasQuestion
      ? [{ factor: "question_hook", impact: "positive", deltaPct: 8.0, message: "Question hook invites comments" }]
      : []),
  ];

  const result = {
    modelVersion: LOCAL_FALLBACK_MODEL_VERSION,
    predictedScore,
    normalizedScore: normalizeScore(predictedScore, baselineScore),
    baselineScore,
    expectedLiftPct,
    confidence: "low",
    coldStart: true,
    historySampleCount: pastHistory.length,
    trainingSampleCount: baseList.length,
    channel: ch,
    currentFormat: fmt,
    featureSnapshot,
    drivers,
    source: "local-fallback",
  };

  if (includeRecommendations) {
    const priors = FORMAT_PRIORS[ch] || FORMAT_PRIORS.instagram;
    const formatComparison = Object.entries(priors)
      .map(([candidateFmt, candidateMult]) => {
        const candidateScore = Math.round((predictedScore * (candidateMult / fmtMult)) * 100) / 100;
        const lift = Math.round(((candidateScore - predictedScore) / Math.max(predictedScore, 1)) * 1000) / 10;
        return {
          format: candidateFmt,
          label: FORMAT_LABELS[candidateFmt] || candidateFmt,
          predictedScore: candidateScore,
          expectedLiftPct: lift,
          isCurrent: candidateFmt === fmt,
        };
      })
      .sort((a, b) => b.predictedScore - a.predictedScore);

    const slotDefs = DEFAULT_SLOTS_BY_CHANNEL[ch] || DEFAULT_SLOTS_BY_CHANNEL.instagram;
    const recommendedTimeSlots = slotDefs.map((s) => {
      const endHour = (s.hour + 2) % 24;
      const windowLabel = `${String(s.hour).padStart(2, "0")}:00–${String(endHour).padStart(2, "0")}:00`;
      return {
        dayOfWeek: s.dayOfWeek,
        dayLabel: DAY_LABELS[s.dayOfWeek],
        hour: s.hour,
        windowLabel,
        timezone: tz,
        nextOccurrenceIso: nextOccurrenceIso(s.dayOfWeek, s.hour, slotRefDate, tz),
        expectedScore: Math.round(baselineScore * (1 + s.lift / 100) * 100) / 100,
        expectedLiftPct: s.lift,
        sampleCount: 0,
        reason: `Proven starter ${ch} window on ${DAY_LABELS[s.dayOfWeek]} (${windowLabel})`,
      };
    });

    result.recommendedFormat = formatComparison[0].format;
    result.recommendedFormatLabel = formatComparison[0].label;
    result.formatComparison = formatComparison;
    result.recommendedTimeSlots = recommendedTimeSlots;
  }

  return result;
}

function averageRanks(values) {
  const n = values.length;
  const indexed = values.map((v, i) => [i, v]).sort((a, b) => a[1] - b[1]);
  const ranks = new Array(n).fill(0);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && indexed[j + 1][1] === indexed[i][1]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[indexed[k][0]] = avg;
    i = j + 1;
  }
  return ranks;
}

function computeSpearmanRho(yTrue, yPred) {
  const n = yTrue.length;
  if (n < 2) return 0;
  const rt = averageRanks(yTrue);
  const rp = averageRanks(yPred);
  const mt = rt.reduce((a, b) => a + b, 0) / n;
  const mp = rp.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dt = 0;
  let dp = 0;
  for (let i = 0; i < n; i++) {
    const a = rt[i] - mt;
    const b = rp[i] - mp;
    num += a * b;
    dt += a * a;
    dp += b * b;
  }
  const denom = Math.sqrt(dt * dp);
  return denom < 1e-12 ? 0 : Math.round((num / denom) * 10000) / 10000;
}

function computeMetricsForRecords(records = []) {
  const evaluated = records.filter(
    (r) => typeof r.actualScore === "number" && typeof r.predictedScore === "number"
  );
  if (evaluated.length === 0) {
    return {
      count: 0,
      mae: null,
      rmse: null,
      spearmanRho: null,
      baselineMae: null,
      beatsBaselineMae: null,
    };
  }
  const yTrue = evaluated.map((r) => r.actualScore);
  const yPred = evaluated.map((r) => r.predictedScore);
  const yBase = evaluated.map((r) =>
    typeof r.baselineScore === "number" ? r.baselineScore : yTrue.reduce((a, b) => a + b, 0) / yTrue.length
  );

  const maeVal = yTrue.reduce((sum, y, i) => sum + Math.abs(y - yPred[i]), 0) / yTrue.length;
  const rmseVal = Math.sqrt(yTrue.reduce((sum, y, i) => sum + (y - yPred[i]) ** 2, 0) / yTrue.length);
  const baseMae = yTrue.reduce((sum, y, i) => sum + Math.abs(y - yBase[i]), 0) / yTrue.length;

  return {
    count: evaluated.length,
    mae: Math.round(maeVal * 10000) / 10000,
    rmse: Math.round(rmseVal * 10000) / 10000,
    spearmanRho: computeSpearmanRho(yTrue, yPred),
    baselineMae: Math.round(baseMae * 10000) / 10000,
    beatsBaselineMae: maeVal < baseMae,
  };
}

module.exports = {
  LOCAL_FALLBACK_MODEL_VERSION,
  getLocalDateParts,
  zonedWallTimeToUtc,
  nextOccurrenceIso,
  predictEngagementLocally,
  computeMetricsForRecords,
  computeSpearmanRho,
};
