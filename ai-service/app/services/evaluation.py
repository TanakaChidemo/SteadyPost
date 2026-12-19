"""Time-based evaluation harness for F06 engagement prediction acceptance bar.

Implements:
1. Strict chronological train/test split (no future data ever trains past predictions).
2. Error (MAE, RMSE) and rank correlation (Spearman rho, Kendall tau-b) vs.
   the account's own past average engagement baseline.
3. Separate timing recommendation evaluation vs. a fixed weekly slot baseline.
"""

import math

from app.services.engagement_predictor import (
    compute_engagement_score,
    predict_engagement,
)
from app.services.feature_extractor import (
    normalize_channel,
    parse_timestamp_utc,
    to_local_datetime,
)
from app.services.time_slot_recommender import (
    DAY_LABELS,
    nearest_candidate_hour,
    recommend_time_slots,
)


def mae(y_true: list[float], y_pred: list[float]) -> float:
    if not y_true:
        return 0.0
    return round(
        sum(abs(a - b) for a, b in zip(y_true, y_pred)) / len(y_true), 4
    )


def rmse(y_true: list[float], y_pred: list[float]) -> float:
    if not y_true:
        return 0.0
    return round(
        math.sqrt(sum((a - b) ** 2 for a, b in zip(y_true, y_pred)) / len(y_true)),
        4,
    )


def _average_ranks(values: list[float]) -> list[float]:
    n = len(values)
    indexed = sorted(enumerate(values), key=lambda kv: kv[1])
    ranks = [0.0] * n
    i = 0
    while i < n:
        j = i
        while j + 1 < n and indexed[j + 1][1] == indexed[i][1]:
            j += 1
        avg_rank = (i + j) / 2.0 + 1.0
        for k in range(i, j + 1):
            ranks[indexed[k][0]] = avg_rank
        i = j + 1
    return ranks


def spearman_rho(y_true: list[float], y_pred: list[float]) -> float:
    n = len(y_true)
    if n < 2:
        return 0.0
    r_true = _average_ranks(y_true)
    r_pred = _average_ranks(y_pred)
    mean_t = sum(r_true) / n
    mean_p = sum(r_pred) / n
    num = sum((a - mean_t) * (b - mean_p) for a, b in zip(r_true, r_pred))
    den_t = math.sqrt(sum((a - mean_t) ** 2 for a in r_true))
    den_p = math.sqrt(sum((b - mean_p) ** 2 for b in r_pred))
    if den_t < 1e-12 or den_p < 1e-12:
        return 0.0
    return round(num / (den_t * den_p), 4)


def kendall_tau(y_true: list[float], y_pred: list[float]) -> float:
    n = len(y_true)
    if n < 2:
        return 0.0
    concordant = 0
    discordant = 0
    ties_x = 0
    ties_y = 0
    for i in range(n):
        for j in range(i + 1, n):
            dx = y_true[i] - y_true[j]
            dy = y_pred[i] - y_pred[j]
            if dx == 0 and dy == 0:
                continue
            if dx == 0:
                ties_x += 1
            elif dy == 0:
                ties_y += 1
            elif dx * dy > 0:
                concordant += 1
            else:
                discordant += 1

    denom = math.sqrt(
        (concordant + discordant + ties_x) * (concordant + discordant + ties_y)
    )
    if denom < 1e-12:
        return 0.0
    return round((concordant - discordant) / denom, 4)


def _normalize_eval_items(history: list[dict]) -> list[dict]:
    items = []
    for raw in (history or []):
        pub_utc = parse_timestamp_utc(raw.get("publishedAt") or raw.get("scheduledAt"))
        if pub_utc is None:
            continue
        actual = raw.get("actualScore")
        if actual is None and isinstance(raw.get("metrics"), dict):
            actual = compute_engagement_score(raw["metrics"])
        if actual is None:
            continue
        items.append(
            {
                **raw,
                "channel": normalize_channel(raw.get("channel")),
                "publishedAtUtc": pub_utc,
                "publishedAt": pub_utc.isoformat().replace("+00:00", "Z"),
                "actualScore": float(actual),
            }
        )
    items.sort(key=lambda x: x["publishedAtUtc"])
    return items


def evaluate_time_split(
    history: list[dict],
    *,
    train_ratio: float = 0.7,
    min_train: int = 8,
    timezone: str = "UTC",
    model_version: str | None = None,
    walk_forward: bool = True,
) -> dict:
    """Evaluate predicted vs. actual engagement on a strict temporal holdout."""
    items = _normalize_eval_items(history)
    total = len(items)
    if total < min_train + 2:
        return {
            "sufficientData": False,
            "reason": (
                f"Need at least {min_train + 2} chronological posts with metrics "
                f"(found {total})."
            ),
            "sampleCounts": {"total": total, "train": total, "test": 0},
        }

    split_idx = max(min_train, int(round(total * train_ratio)))
    split_idx = min(split_idx, total - 2)

    train_items = items[:split_idx]
    test_items = items[split_idx:]

    y_true = []
    y_model = []
    y_baseline = []
    per_post = []
    active_version = model_version or "f06-ridge-v1"

    for idx, test_post in enumerate(test_items):
        # Strictly past posts only (never include test_post or future timestamps)
        if walk_forward:
            available_past = [
                p for p in items[: split_idx + idx]
                if p["publishedAtUtc"] < test_post["publishedAtUtc"]
            ]
        else:
            available_past = [
                p for p in train_items
                if p["publishedAtUtc"] < test_post["publishedAtUtc"]
            ]

        same_ch_past = [
            p["actualScore"] for p in available_past
            if p["channel"] == test_post["channel"]
        ]
        if same_ch_past:
            baseline_pred = sum(same_ch_past) / len(same_ch_past)
        elif available_past:
            baseline_pred = sum(p["actualScore"] for p in available_past) / len(available_past)
        else:
            baseline_pred = 0.0

        pred_result = predict_engagement(
            test_post,
            channel=test_post["channel"],
            scheduled_at=test_post["publishedAt"],
            timezone=timezone,
            history=available_past,
            reference_time=test_post["publishedAt"],
            include_recommendations=False,
            model_version=model_version,
        )
        active_version = pred_result["modelVersion"]

        y_true.append(test_post["actualScore"])
        y_model.append(pred_result["predictedScore"])
        y_baseline.append(round(baseline_pred, 4))

        per_post.append(
            {
                "postId": test_post.get("id") or test_post.get("postId"),
                "publishedAt": test_post["publishedAt"],
                "channel": test_post["channel"],
                "actualScore": test_post["actualScore"],
                "predictedScore": pred_result["predictedScore"],
                "baselineScore": round(baseline_pred, 2),
                "modelVersion": active_version,
            }
        )

    model_mae = mae(y_true, y_model)
    model_rmse = rmse(y_true, y_model)
    model_spearman = spearman_rho(y_true, y_model)
    model_kendall = kendall_tau(y_true, y_model)

    base_mae = mae(y_true, y_baseline)
    base_rmse = rmse(y_true, y_baseline)
    base_spearman = spearman_rho(y_true, y_baseline)
    base_kendall = kendall_tau(y_true, y_baseline)

    mae_reduction = (
        round(((base_mae - model_mae) / base_mae) * 100.0, 2) if base_mae > 0 else 0.0
    )
    rmse_reduction = (
        round(((base_rmse - model_rmse) / base_rmse) * 100.0, 2) if base_rmse > 0 else 0.0
    )

    return {
        "sufficientData": True,
        "evaluationMethod": "time_based_walk_forward" if walk_forward else "time_based_holdout",
        "sampleCounts": {
            "total": total,
            "train": len(train_items),
            "test": len(test_items),
        },
        "temporalBoundary": {
            "trainStart": train_items[0]["publishedAt"],
            "trainEnd": train_items[-1]["publishedAt"],
            "testStart": test_items[0]["publishedAt"],
            "testEnd": test_items[-1]["publishedAt"],
            "leakageFree": train_items[-1]["publishedAtUtc"] <= test_items[0]["publishedAtUtc"],
        },
        "model": {
            "modelVersion": active_version,
            "mae": model_mae,
            "rmse": model_rmse,
            "spearmanRho": model_spearman,
            "kendallTau": model_kendall,
        },
        "baseline": {
            "name": "account_historical_average",
            "mae": base_mae,
            "rmse": base_rmse,
            "spearmanRho": base_spearman,
            "kendallTau": base_kendall,
        },
        "improvement": {
            "maeReductionPct": mae_reduction,
            "rmseReductionPct": rmse_reduction,
            "beatsBaselineMae": model_mae < base_mae,
            "beatsBaselineRmse": model_rmse < base_rmse,
            "positiveRankCorrelation": model_spearman > 0.0,
        },
        "predictions": per_post,
    }


def evaluate_timing_recommendations(
    history: list[dict],
    *,
    channel: str | None = None,
    fixed_slot: tuple[int, int] = (2, 10),
    train_ratio: float = 0.6,
    top_k: int = 3,
    timezone: str = "UTC",
) -> dict:
    """Evaluate recommended posting slots vs. a fixed weekly slot on future posts."""
    items = _normalize_eval_items(history)
    if channel:
        ch_norm = normalize_channel(channel)
        items = [i for i in items if i["channel"] == ch_norm]
    else:
        ch_norm = items[0]["channel"] if items else "instagram"

    if len(items) < 12:
        return {
            "sufficientData": False,
            "reason": f"Need at least 12 posts to evaluate timing (found {len(items)}).",
        }

    split_idx = max(6, int(round(len(items) * train_ratio)))
    split_idx = min(split_idx, len(items) - 4)
    train_items = items[:split_idx]
    test_items = items[split_idx:]

    train_mean = sum(p["actualScore"] for p in train_items) / len(train_items)
    recommended = recommend_time_slots(
        ch_norm,
        train_items,
        timezone=timezone,
        reference_time=test_items[0]["publishedAt"],
        baseline_score=train_mean,
        top_k=top_k,
    )
    rec_keys = {(s["dayOfWeek"], s["hour"]) for s in recommended}
    fixed_day, fixed_hour = int(fixed_slot[0]) % 7, nearest_candidate_hour(fixed_slot[1])

    rec_scores = []
    fixed_scores = []
    all_test_scores = []

    for post in test_items:
        local_dt = to_local_datetime(post["publishedAtUtc"], timezone)
        slot_key = (local_dt.weekday(), nearest_candidate_hour(local_dt.hour))
        score = post["actualScore"]
        all_test_scores.append(score)
        if slot_key in rec_keys:
            rec_scores.append(score)
        if slot_key == (fixed_day, fixed_hour):
            fixed_scores.append(score)

    overall_mean = round(sum(all_test_scores) / len(all_test_scores), 2)
    rec_mean = round(sum(rec_scores) / len(rec_scores), 2) if rec_scores else None
    fixed_mean = round(sum(fixed_scores) / len(fixed_scores), 2) if fixed_scores else overall_mean

    lift_vs_fixed = (
        round(((rec_mean - fixed_mean) / max(fixed_mean, 1.0)) * 100.0, 2)
        if rec_mean is not None
        else 0.0
    )

    return {
        "sufficientData": True,
        "channel": ch_norm,
        "sampleCounts": {
            "train": len(train_items),
            "test": len(test_items),
            "matchedRecommended": len(rec_scores),
            "matchedFixedSlot": len(fixed_scores),
        },
        "fixedSlot": {
            "dayOfWeek": fixed_day,
            "dayLabel": DAY_LABELS[fixed_day],
            "hour": fixed_hour,
            "meanEngagement": fixed_mean,
        },
        "recommendedSlots": recommended,
        "recommendedMeanEngagement": rec_mean,
        "overallTestMean": overall_mean,
        "liftVsFixedSlotPct": lift_vs_fixed,
        "beatsFixedSlot": (rec_mean is not None and rec_mean > fixed_mean),
    }
