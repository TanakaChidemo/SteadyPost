"""F06 Engagement prediction model (cold-start prior + time-weighted Ridge).

Architecture notes:
- Stateless: accepts the draft and strictly historical workspace posts + metrics.
- Reproducible: returns ``modelVersion`` and ``featureSnapshot`` on every call.
- Zero heavy ML dependencies: pure-Python L2-regularized linear regression
  (Gaussian elimination with partial pivoting) keeps Docker builds fast and small.
"""

from datetime import datetime, timezone as dt_timezone
import math

from app.services.feature_extractor import (
    NUMERIC_FEATURE_NAMES,
    VALID_GBP_FORMATS,
    VALID_SOCIAL_FORMATS,
    extract_features,
    normalize_channel,
    parse_timestamp_utc,
    vectorize_features,
)
from app.services.time_slot_recommender import (
    recommend_time_slots,
    slot_prior_multiplier,
)

PRIOR_MODEL_VERSION = "f06-prior-v1"
RIDGE_MODEL_VERSION = "f06-ridge-v1"
MIN_HISTORY_FOR_RIDGE = 8
DEFAULT_RIDGE_ALPHA = 3.0
SHRINKAGE_K = 8.0
RECENCY_HALF_LIFE_DAYS = 90.0

DEFAULT_CHANNEL_BASELINES = {
    "instagram": 65.0,
    "facebook": 50.0,
    "twitter": 40.0,
    "linkedin": 55.0,
    "gbp": 35.0,
}

FORMAT_PRIORS = {
    "instagram": {
        "text": 0.72,
        "single_image": 1.00,
        "carousel": 1.18,
        "video": 1.15,
    },
    "facebook": {
        "text": 0.85,
        "single_image": 1.04,
        "carousel": 1.10,
        "video": 1.14,
    },
    "twitter": {
        "text": 0.94,
        "single_image": 1.08,
        "carousel": 1.10,
        "video": 1.12,
    },
    "linkedin": {
        "text": 0.92,
        "single_image": 1.05,
        "carousel": 1.18,
        "video": 1.08,
    },
    "gbp": {
        "gbp_standard": 0.96,
        "gbp_offer": 1.22,
        "gbp_event": 1.14,
        "gbp_alert": 0.90,
    },
}

FORMAT_LABELS = {
    "text": "Text-only post",
    "single_image": "Single image post",
    "carousel": "Multi-image carousel",
    "video": "Short video / Reel",
    "gbp_standard": "GBP Update (Standard)",
    "gbp_offer": "GBP Promotional Offer",
    "gbp_event": "GBP Local Event",
    "gbp_alert": "GBP Alert Notice",
}


def compute_engagement_score(metrics: dict | None) -> float:
    """Canonical engagement score aligned with backend postMetrics.model.js."""
    if not isinstance(metrics, dict):
        return 0.0
    likes = float(metrics.get("likes") or 0.0)
    comments = float(metrics.get("comments") or 0.0)
    shares = float(metrics.get("shares") or 0.0)
    clicks = float(metrics.get("clicks") or 0.0)
    reach = float(metrics.get("reach") or 0.0)
    submissions = float(metrics.get("formSubmissions") or 0.0)

    score = (
        likes * 1.0
        + comments * 2.0
        + shares * 3.0
        + clicks * 1.5
        + math.floor(reach * 0.05 + 0.5)
        + submissions * 5.0
    )
    return round(max(score, 0.0), 4)


def compute_recency_weight(age_days: float) -> float:
    """True exponential half-life decay: weight == 0.5 at RECENCY_HALF_LIFE_DAYS."""
    clamped = max(float(age_days), 0.0)
    return 0.5 ** (clamped / RECENCY_HALF_LIFE_DAYS)


def _solve_linear_system(matrix: list[list[float]], rhs: list[float]) -> list[float]:
    """Solve A x = b using Gaussian elimination with partial pivoting."""
    n = len(rhs)
    if n == 0:
        return []

    aug = [row[:] + [rhs[i]] for i, row in enumerate(matrix)]

    for col in range(n):
        pivot_row = max(range(col, n), key=lambda r: abs(aug[r][col]))
        if abs(aug[pivot_row][col]) < 1e-12:
            continue
        aug[col], aug[pivot_row] = aug[pivot_row], aug[col]

        pivot = aug[col][col]
        for j in range(col, n + 1):
            aug[col][j] /= pivot

        for r in range(n):
            if r == col:
                continue
            factor = aug[r][col]
            if factor == 0.0:
                continue
            for j in range(col, n + 1):
                aug[r][j] -= factor * aug[col][j]

    return [aug[i][n] for i in range(n)]


class WeightedRidgeModel:
    """Pure-Python weighted Ridge regressor with feature standardization."""

    def __init__(self, alpha: float = DEFAULT_RIDGE_ALPHA):
        self.alpha = float(alpha)
        self.means: list[float] = []
        self.stds: list[float] = []
        self.intercept: float = 0.0
        self.weights: list[float] = []
        self.fitted: bool = False
        self.train_rmse: float = 0.0

    def fit(
        self,
        features: list[list[float]],
        targets: list[float],
        sample_weights: list[float] | None = None,
    ) -> "WeightedRidgeModel":
        n = len(features)
        if n == 0 or not features[0]:
            return self
        p = len(features[0])
        weights = (
            [float(w) for w in sample_weights]
            if sample_weights is not None
            else [1.0] * n
        )
        total_w = sum(weights) or 1.0

        self.means = [
            sum(weights[i] * features[i][j] for i in range(n)) / total_w
            for j in range(p)
        ]
        self.stds = []
        for j in range(p):
            var = (
                sum(weights[i] * ((features[i][j] - self.means[j]) ** 2) for i in range(n))
                / total_w
            )
            std = math.sqrt(var)
            self.stds.append(std if std > 1e-8 else 1.0)

        self.intercept = sum(weights[i] * targets[i] for i in range(n)) / total_w

        z_rows = [
            [(features[i][j] - self.means[j]) / self.stds[j] for j in range(p)]
            for i in range(n)
        ]
        y_centered = [targets[i] - self.intercept for i in range(n)]

        # Build X^T W X + alpha * I and X^T W y
        xtx = [[0.0] * p for _ in range(p)]
        xty = [0.0] * p
        for i in range(n):
            wi = weights[i]
            zi = z_rows[i]
            yi = y_centered[i]
            for j in range(p):
                wz = wi * zi[j]
                xty[j] += wz * yi
                for k in range(j, p):
                    xtx[j][k] += wz * zi[k]

        for j in range(p):
            xtx[j][j] += self.alpha
            for k in range(j):
                xtx[j][k] = xtx[k][j]

        self.weights = _solve_linear_system(xtx, xty)
        self.fitted = True

        sq_err = 0.0
        for i in range(n):
            pred = self.predict_vector(features[i])
            sq_err += (targets[i] - pred) ** 2
        self.train_rmse = math.sqrt(sq_err / n)
        return self

    def predict_vector(self, vec: list[float]) -> float:
        if not self.fitted:
            return self.intercept
        total = self.intercept
        for j, val in enumerate(vec):
            z = (val - self.means[j]) / self.stds[j]
            total += self.weights[j] * z
        return max(total, 0.0)

    def feature_contributions(self, vec: list[float]) -> dict[str, float]:
        if not self.fitted:
            return {}
        contribs = {}
        for j, name in enumerate(NUMERIC_FEATURE_NAMES):
            z = (vec[j] - self.means[j]) / self.stds[j]
            contribs[name] = self.weights[j] * z
        return contribs


def _prior_score_and_factors(
    snapshot: dict, baseline_score: float
) -> tuple[float, list[dict]]:
    """Domain-informed cold-start prior around the baseline score."""
    ch = snapshot["channel"]
    fmt = snapshot["format"]
    fmt_mult = FORMAT_PRIORS.get(ch, {}).get(fmt, 1.0)
    slot_mult = slot_prior_multiplier(ch, snapshot["dayOfWeek"], snapshot["hourOfDay"])

    length_effect = (snapshot["lengthFitScore"] - 0.70) * 0.22
    hashtag_effect = (snapshot["hashtagFitScore"] - 0.65) * 0.14
    question_effect = 0.08 if snapshot["hasQuestion"] else 0.0
    cta_effect = 0.10 if (snapshot["hasCta"] or snapshot["gbpHasCta"]) else -0.02
    tone_effect = (snapshot["toneMatchScore"] - 0.75) * 0.12
    emoji_effect = 0.04 if (1 <= snapshot["emojiCount"] <= 4) else (
        -0.04 if snapshot["emojiCount"] > 8 else 0.0
    )

    combined_mult = (
        fmt_mult
        * (0.5 + 0.5 * slot_mult)
        * (1.0 + length_effect + hashtag_effect + question_effect + cta_effect
           + tone_effect + emoji_effect)
    )
    combined_mult = max(0.35, min(2.25, combined_mult))
    predicted = max(baseline_score * combined_mult, 1.0)

    factors = [
        {
            "factor": "format",
            "deltaPct": round((fmt_mult - 1.0) * 100.0, 1),
            "message": (
                f"{FORMAT_LABELS.get(fmt, fmt)} format "
                f"({'above' if fmt_mult >= 1.0 else 'below'} {ch} average)"
            ),
        },
        {
            "factor": "timing",
            "deltaPct": round(((0.5 + 0.5 * slot_mult) - 1.0) * 100.0, 1),
            "message": (
                f"Scheduled window ({snapshot['timeBucket']}) "
                f"{'aligns with' if slot_mult >= 1.0 else 'is outside'} peak {ch} hours"
            ),
        },
        {
            "factor": "length",
            "deltaPct": round(length_effect * 100.0, 1),
            "message": (
                "Caption length fits ideal channel range"
                if snapshot["lengthFitScore"] >= 0.8
                else f"Caption length ({snapshot['charCount']} chars) is outside ideal {ch} range"
            ),
        },
        {
            "factor": "cta",
            "deltaPct": round(cta_effect * 100.0, 1),
            "message": (
                "Clear call-to-action encourages clicks and replies"
                if (snapshot["hasCta"] or snapshot["gbpHasCta"])
                else "Adding a clear call-to-action can lift responses"
            ),
        },
        {
            "factor": "question_hook",
            "deltaPct": round(question_effect * 100.0, 1),
            "message": "Question hook invites comments and conversation",
        },
        {
            "factor": "hashtags",
            "deltaPct": round(hashtag_effect * 100.0, 1),
            "message": (
                f"Hashtag count ({snapshot['hashtagCount']}) fits {ch} norms"
                if snapshot["hashtagFitScore"] >= 0.75
                else f"Adjust hashtag count ({snapshot['hashtagCount']}) for {ch}"
            ),
        },
    ]
    return round(predicted, 2), factors


def normalize_score(predicted_score: float, baseline_score: float) -> int:
    """Map raw score onto a 0–100 display index centered around 60 at baseline."""
    base = max(float(baseline_score or 1.0), 1.0)
    ratio = float(predicted_score) / base
    # Smoothly map ratio=1.0 -> 60, ratio=1.5 -> ~82, ratio=0.5 -> ~35
    scaled = 60.0 + 45.0 * math.log(max(ratio, 0.05))
    return int(max(5, min(99, round(scaled))))


def _prepare_history(
    history: list[dict] | None,
    channel: str,
    reference_utc: datetime,
    timezone: str,
) -> list[dict]:
    """Filter strictly to past posts with known engagement scores."""
    ch = normalize_channel(channel)
    cleaned = []
    for item in (history or []):
        pub_utc = parse_timestamp_utc(item.get("publishedAt") or item.get("scheduledAt"))
        if pub_utc is None or pub_utc >= reference_utc:
            continue

        actual = item.get("actualScore")
        if actual is None and isinstance(item.get("metrics"), dict):
            actual = compute_engagement_score(item["metrics"])
        if actual is None:
            continue

        item_ch = normalize_channel(item.get("channel"))
        cleaned.append(
            {
                **item,
                "channel": item_ch,
                "publishedAtUtc": pub_utc,
                "actualScore": float(actual),
                "sameChannel": item_ch == ch,
            }
        )

    cleaned.sort(key=lambda x: x["publishedAtUtc"])
    return cleaned


def _compute_baseline(cleaned_history: list[dict], channel: str) -> tuple[float, int]:
    ch = normalize_channel(channel)
    same_ch = [h["actualScore"] for h in cleaned_history if h["sameChannel"]]
    if len(same_ch) >= 3:
        return round(sum(same_ch) / len(same_ch), 4), len(same_ch)
    if cleaned_history:
        all_scores = [h["actualScore"] for h in cleaned_history]
        return round(sum(all_scores) / len(all_scores), 4), len(all_scores)
    return DEFAULT_CHANNEL_BASELINES[ch], 0


def _fit_workspace_ridge(
    cleaned_history: list[dict],
    channel: str,
    baseline_score: float,
    reference_utc: datetime,
    timezone: str,
) -> tuple[WeightedRidgeModel | None, int]:
    """Fit weighted Ridge strictly on past posts (preferring same-channel)."""
    same_ch = [h for h in cleaned_history if h["sameChannel"]]
    train_items = same_ch if len(same_ch) >= MIN_HISTORY_FOR_RIDGE else cleaned_history
    if len(train_items) < MIN_HISTORY_FOR_RIDGE:
        return None, len(train_items)

    x_rows = []
    y_vals = []
    w_vals = []

    for item in train_items:
        snap = extract_features(
            item,
            channel=item["channel"],
            scheduled_at=item["publishedAtUtc"],
            timezone=timezone,
            channel_historical_mean=baseline_score,
        )
        x_rows.append(vectorize_features(snap))
        y_vals.append(item["actualScore"])

        age_days = max(
            (reference_utc - item["publishedAtUtc"]).total_seconds() / 86400.0, 0.0
        )
        recency_w = compute_recency_weight(age_days)
        channel_w = 1.0 if item["sameChannel"] else 0.5
        w_vals.append(recency_w * channel_w)

    model = WeightedRidgeModel(alpha=DEFAULT_RIDGE_ALPHA).fit(x_rows, y_vals, w_vals)
    return model, len(train_items)


def _score_snapshot(
    snapshot: dict,
    baseline_score: float,
    ridge_model: WeightedRidgeModel | None,
    train_count: int,
    force_model_version: str | None = None,
) -> tuple[float, str, bool, list[dict]]:
    prior_pred, prior_factors = _prior_score_and_factors(snapshot, baseline_score)

    use_ridge = (
        ridge_model is not None
        and ridge_model.fitted
        and force_model_version != PRIOR_MODEL_VERSION
    )

    if not use_ridge:
        drivers = _format_drivers(prior_factors)
        return round(prior_pred, 2), PRIOR_MODEL_VERSION, True, drivers

    vec = vectorize_features(snapshot)
    ridge_pred = ridge_model.predict_vector(vec)
    blend_alpha = train_count / (train_count + SHRINKAGE_K)
    blended = blend_alpha * ridge_pred + (1.0 - blend_alpha) * prior_pred
    blended = max(blended, 0.5)

    contribs = ridge_model.feature_contributions(vec)
    drivers = _build_blended_drivers(
        snapshot, contribs, prior_factors, baseline_score, blend_alpha
    )
    return round(blended, 2), RIDGE_MODEL_VERSION, False, drivers


def _format_drivers(raw_factors: list[dict], limit: int = 4) -> list[dict]:
    ranked = sorted(
        [f for f in raw_factors if abs(f["deltaPct"]) >= 1.5],
        key=lambda f: -abs(f["deltaPct"]),
    )[:limit]
    return [
        {
            "factor": f["factor"],
            "impact": "positive" if f["deltaPct"] > 0 else "negative",
            "deltaPct": f["deltaPct"],
            "message": f["message"],
        }
        for f in ranked
    ]


def _build_blended_drivers(
    snapshot: dict,
    contribs: dict[str, float],
    prior_factors: list[dict],
    baseline_score: float,
    blend_alpha: float,
) -> list[dict]:
    base = max(baseline_score, 1.0)
    # Aggregate Ridge feature contributions into user-friendly buckets
    ridge_buckets = {
        "format": (
            contribs.get("hasImage", 0.0)
            + contribs.get("hasVideo", 0.0)
            + contribs.get("isCarousel", 0.0)
            + contribs.get("isGbpPromo", 0.0)
        ),
        "timing": (
            contribs.get("isPrimeHour", 0.0)
            + contribs.get("isWeekend", 0.0)
            + contribs.get("hourSin", 0.0)
            + contribs.get("hourCos", 0.0)
            + contribs.get("daySin", 0.0)
            + contribs.get("dayCos", 0.0)
        ),
        "length": contribs.get("lengthFitScore", 0.0) + contribs.get("wordCountLog", 0.0),
        "cta": contribs.get("hasCta", 0.0) + contribs.get("gbpHasCta", 0.0),
        "question_hook": contribs.get("hasQuestion", 0.0),
        "hashtags": contribs.get("hashtagFitScore", 0.0),
    }

    blended_factors = []
    for pf in prior_factors:
        key = pf["factor"]
        ridge_pct = (ridge_buckets.get(key, 0.0) / base) * 100.0
        combined_pct = round(
            blend_alpha * ridge_pct + (1.0 - blend_alpha) * pf["deltaPct"], 1
        )
        blended_factors.append({**pf, "deltaPct": combined_pct})

    return _format_drivers(blended_factors)


def _recommend_format(
    draft: dict,
    channel: str,
    scheduled_at,
    timezone: str,
    baseline_score: float,
    current_score: float,
    current_format: str,
    ridge_model: WeightedRidgeModel | None,
    train_count: int,
    force_model_version: str | None = None,
) -> tuple[str, list[dict]]:
    ch = normalize_channel(channel)
    candidates = VALID_GBP_FORMATS if ch == "gbp" else VALID_SOCIAL_FORMATS
    comparisons = []

    for fmt in candidates:
        snap = extract_features(
            draft,
            channel=ch,
            scheduled_at=scheduled_at,
            timezone=timezone,
            channel_historical_mean=baseline_score,
            format_override=fmt,
        )
        score, _, _, _ = _score_snapshot(
            snap,
            baseline_score,
            ridge_model,
            train_count,
            force_model_version=force_model_version,
        )
        lift_vs_current = round(
            ((score - max(current_score, 1.0)) / max(current_score, 1.0)) * 100.0, 1
        )
        comparisons.append(
            {
                "format": fmt,
                "label": FORMAT_LABELS.get(fmt, fmt),
                "predictedScore": score,
                "expectedLiftPct": lift_vs_current,
                "isCurrent": fmt == current_format,
            }
        )

    comparisons.sort(key=lambda c: (-c["predictedScore"], not c["isCurrent"]))
    return comparisons[0]["format"], comparisons


def predict_engagement(
    draft: dict,
    *,
    channel: str | None = None,
    scheduled_at=None,
    timezone: str = "UTC",
    history: list[dict] | None = None,
    reference_time=None,
    include_recommendations: bool = True,
    model_version: str | None = None,
) -> dict:
    """Predict pre-publish engagement, format, and time slots for a draft."""
    ch = normalize_channel(channel or draft.get("channel"))
    now_utc = datetime.now(dt_timezone.utc)
    explicit_ref = parse_timestamp_utc(reference_time)
    sched_utc = parse_timestamp_utc(scheduled_at)
    if explicit_ref is not None:
        ref_utc = explicit_ref
        slot_ref_utc = explicit_ref
    else:
        ref_utc = max(now_utc, sched_utc) if sched_utc is not None else now_utc
        slot_ref_utc = now_utc
    cleaned_history = _prepare_history(history, ch, ref_utc, timezone)
    baseline_score, baseline_sample_count = _compute_baseline(cleaned_history, ch)

    ridge_model, train_count = _fit_workspace_ridge(
        cleaned_history, ch, baseline_score, ref_utc, timezone
    )

    snapshot = extract_features(
        draft,
        channel=ch,
        scheduled_at=scheduled_at or ref_utc,
        timezone=timezone,
        channel_historical_mean=baseline_score if baseline_sample_count > 0 else None,
    )

    predicted_score, active_version, cold_start, drivers = _score_snapshot(
        snapshot,
        baseline_score,
        ridge_model,
        train_count,
        force_model_version=model_version,
    )

    expected_lift_pct = round(
        ((predicted_score - max(baseline_score, 1.0)) / max(baseline_score, 1.0)) * 100.0,
        1,
    )

    if cold_start:
        confidence = "low"
    elif train_count >= 20:
        confidence = "high"
    else:
        confidence = "medium"

    result = {
        "modelVersion": active_version,
        "predictedScore": predicted_score,
        "normalizedScore": normalize_score(predicted_score, baseline_score),
        "baselineScore": round(baseline_score, 2),
        "expectedLiftPct": expected_lift_pct,
        "confidence": confidence,
        "coldStart": cold_start,
        "historySampleCount": len(cleaned_history),
        "trainingSampleCount": train_count,
        "channel": ch,
        "currentFormat": snapshot["format"],
        "featureSnapshot": snapshot,
        "drivers": drivers,
    }

    if include_recommendations:
        rec_format, format_comparison = _recommend_format(
            draft,
            ch,
            scheduled_at or ref_utc,
            timezone,
            baseline_score,
            predicted_score,
            snapshot["format"],
            ridge_model,
            train_count,
            force_model_version=model_version,
        )
        time_slots = recommend_time_slots(
            ch,
            cleaned_history,
            timezone=timezone,
            reference_time=slot_ref_utc,
            baseline_score=baseline_score,
            top_k=3,
        )
        result["recommendedFormat"] = rec_format
        result["recommendedFormatLabel"] = FORMAT_LABELS.get(rec_format, rec_format)
        result["formatComparison"] = format_comparison
        result["recommendedTimeSlots"] = time_slots

    return result
