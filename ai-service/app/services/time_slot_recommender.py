"""Empirical Bayes posting time-slot recommender for F06.

Combines channel-specific engagement priors with strictly historical workspace
performance (no future data leakage) to rank upcoming posting windows.
"""

from datetime import datetime, timedelta, timezone as dt_timezone
from zoneinfo import ZoneInfo

from app.services.feature_extractor import (
    normalize_channel,
    parse_timestamp_utc,
    to_local_datetime,
)

DAY_LABELS = (
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
)

CANDIDATE_HOURS = (8, 10, 12, 14, 16, 18, 20)

# Day-of-week prior multipliers (0=Mon .. 6=Sun)
CHANNEL_DAY_PRIORS = {
    "instagram": (0.98, 1.07, 1.09, 1.08, 1.02, 0.94, 0.92),
    "facebook": (0.96, 1.04, 1.10, 1.08, 1.05, 0.94, 0.90),
    "twitter": (0.99, 1.08, 1.10, 1.07, 1.00, 0.88, 0.86),
    "linkedin": (0.98, 1.12, 1.14, 1.10, 0.96, 0.72, 0.70),
    "gbp": (0.95, 1.02, 1.05, 1.09, 1.12, 1.06, 0.90),
}

# Hour-of-day prior multipliers mapped over CANDIDATE_HOURS
CHANNEL_HOUR_PRIORS = {
    "instagram": {8: 0.95, 10: 1.04, 12: 1.12, 14: 1.00, 16: 0.98, 18: 1.10, 20: 1.06},
    "facebook": {8: 0.96, 10: 1.09, 12: 1.11, 14: 1.05, 16: 0.98, 18: 0.96, 20: 0.92},
    "twitter": {8: 1.04, 10: 1.11, 12: 1.08, 14: 1.01, 16: 1.03, 18: 0.97, 20: 0.90},
    "linkedin": {8: 1.12, 10: 1.15, 12: 1.08, 14: 0.98, 16: 0.93, 18: 0.82, 20: 0.74},
    "gbp": {8: 0.92, 10: 1.08, 12: 1.12, 14: 1.09, 16: 1.04, 18: 0.96, 20: 0.86},
}


def nearest_candidate_hour(hour: int) -> int:
    return min(CANDIDATE_HOURS, key=lambda h: abs(h - int(hour)))


def slot_prior_multiplier(channel: str, day_of_week: int, hour: int) -> float:
    ch = normalize_channel(channel)
    day_idx = int(day_of_week) % 7
    bucket_hour = nearest_candidate_hour(hour)
    day_mult = CHANNEL_DAY_PRIORS[ch][day_idx]
    hour_mult = CHANNEL_HOUR_PRIORS[ch][bucket_hour]
    return round(day_mult * hour_mult, 4)


def _next_occurrence_iso(
    day_of_week: int,
    hour: int,
    tz_name: str,
    reference_utc: datetime,
) -> str:
    try:
        tz = ZoneInfo(tz_name or "UTC")
    except Exception:
        tz = dt_timezone.utc

    local_ref = reference_utc.astimezone(tz)
    days_ahead = (day_of_week - local_ref.weekday()) % 7
    candidate = local_ref.replace(
        hour=hour, minute=0, second=0, microsecond=0
    ) + timedelta(days=days_ahead)

    if candidate <= local_ref + timedelta(minutes=15):
        candidate += timedelta(days=7)

    return candidate.astimezone(dt_timezone.utc).isoformat().replace("+00:00", "Z")


def recommend_time_slots(
    channel: str,
    history: list[dict] | None = None,
    *,
    timezone: str = "UTC",
    reference_time=None,
    baseline_score: float = 50.0,
    top_k: int = 3,
    shrinkage_m: float = 4.0,
) -> list[dict]:
    """Rank posting time slots using Empirical Bayes shrinkage over past posts."""
    ch = normalize_channel(channel)
    ref_utc = parse_timestamp_utc(reference_time) or datetime.now(dt_timezone.utc)
    base_mean = max(float(baseline_score or 50.0), 1.0)

    slot_scores: dict[tuple[int, int], list[float]] = {}
    channel_history_count = 0

    for item in (history or []):
        pub_utc = parse_timestamp_utc(item.get("publishedAt") or item.get("scheduledAt"))
        if pub_utc is None or pub_utc >= ref_utc:
            continue
        score = item.get("actualScore")
        if score is None:
            continue
        item_ch = normalize_channel(item.get("channel"))
        # Prefer same-channel history; cross-channel posts contribute at half weight
        weight_copies = 2 if item_ch == ch else 1
        if item_ch == ch:
            channel_history_count += 1
        local_dt = to_local_datetime(pub_utc, timezone)
        key = (local_dt.weekday(), nearest_candidate_hour(local_dt.hour))
        slot_scores.setdefault(key, []).extend([float(score)] * weight_copies)

    candidates = []
    for day_idx in range(7):
        for hour in CANDIDATE_HOURS:
            prior_mult = slot_prior_multiplier(ch, day_idx, hour)
            prior_score = base_mean * prior_mult
            observed = slot_scores.get((day_idx, hour), [])
            raw_count = len(observed)
            # Effective sample count reflects real posts (undoing 2x same-channel weight)
            effective_n = raw_count / 2.0
            if observed:
                obs_mean = sum(observed) / raw_count
                posterior = (effective_n * obs_mean + shrinkage_m * prior_score) / (
                    effective_n + shrinkage_m
                )
            else:
                posterior = prior_score

            lift_pct = round(((posterior - base_mean) / base_mean) * 100.0, 1)
            end_hour = (hour + 2) % 24
            window_label = f"{hour:02d}:00–{end_hour:02d}:00"

            if effective_n >= 1.0:
                reason = (
                    f"Backed by past {ch} performance on {DAY_LABELS[day_idx]} "
                    f"({window_label}, {lift_pct:+.1f}% vs avg)"
                )
            elif channel_history_count > 0:
                reason = (
                    f"High-engagement {ch} window on {DAY_LABELS[day_idx]} "
                    f"({window_label}, blended with workspace history)"
                )
            else:
                reason = (
                    f"Proven starter {ch} window on {DAY_LABELS[day_idx]} "
                    f"({window_label})"
                )

            candidates.append(
                {
                    "dayOfWeek": day_idx,
                    "dayLabel": DAY_LABELS[day_idx],
                    "hour": hour,
                    "windowLabel": window_label,
                    "timezone": timezone or "UTC",
                    "nextOccurrenceIso": _next_occurrence_iso(
                        day_idx, hour, timezone, ref_utc
                    ),
                    "expectedScore": round(posterior, 2),
                    "expectedLiftPct": lift_pct,
                    "sampleCount": int(round(effective_n)),
                    "reason": reason,
                }
            )

    candidates.sort(
        key=lambda c: (-c["expectedScore"], -c["sampleCount"], c["dayOfWeek"], c["hour"])
    )

    # Encourage day diversity in top_k when scores are close, falling back to strict order
    selected = []
    seen_days = set()
    for cand in candidates:
        if len(selected) >= top_k:
            break
        if cand["dayOfWeek"] not in seen_days:
            selected.append(cand)
            seen_days.add(cand["dayOfWeek"])

    if len(selected) < top_k:
        for cand in candidates:
            if len(selected) >= top_k:
                break
            if cand not in selected:
                selected.append(cand)

    return selected
