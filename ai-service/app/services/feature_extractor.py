"""Deterministic feature extraction for F06 engagement prediction.

Produces a flat, versioned JSON-serializable ``featureSnapshot`` so every
``PredictionRecord`` can be reproduced and compared across model versions.
"""

from datetime import datetime, timezone as dt_timezone
import math
import re
from zoneinfo import ZoneInfo

FEATURE_SCHEMA_VERSION = "f06-features-v1"

SUPPORTED_CHANNELS = ("instagram", "facebook", "twitter", "linkedin", "gbp")

CHANNEL_IDEAL_LENGTH = {
    "instagram": (80, 350),
    "facebook": (60, 280),
    "twitter": (70, 240),
    "linkedin": (150, 900),
    "gbp": (100, 500),
}

CHANNEL_IDEAL_HASHTAGS = {
    "instagram": (3, 8),
    "facebook": (1, 3),
    "twitter": (1, 2),
    "linkedin": (2, 5),
    "gbp": (0, 2),
}

CTA_PATTERN = re.compile(
    r"\b("
    r"book|order|shop|buy|visit|click|learn more|sign up|register|call|dm|"
    r"message us|comment|share|save|tag|link in bio|reserve|claim|grab|try|"
    r"get started|reply|tell us|let us know|drop a|tap"
    r")\b",
    re.IGNORECASE,
)

URL_PATTERN = re.compile(r"https?://\S+|www\.\S+", re.IGNORECASE)
HASHTAG_PATTERN = re.compile(r"(?<!\w)#([A-Za-z0-9_]+)")
EMOJI_PATTERN = re.compile(
    "["
    "\U0001F300-\U0001F5FF"
    "\U0001F600-\U0001F64F"
    "\U0001F680-\U0001F6FF"
    "\U0001F700-\U0001F77F"
    "\U0001F900-\U0001F9FF"
    "\U00002600-\U000027BF"
    "]",
    flags=re.UNICODE,
)

VIDEO_EXT_PATTERN = re.compile(r"\.(mp4|mov|webm|m4v|avi)(\?.*)?$", re.IGNORECASE)

VALID_SOCIAL_FORMATS = ("text", "single_image", "carousel", "video")
VALID_GBP_FORMATS = ("gbp_standard", "gbp_offer", "gbp_event", "gbp_alert")

PRIME_HOURS_BY_CHANNEL = {
    "instagram": {11, 12, 13, 18, 19, 20},
    "facebook": {9, 10, 11, 12, 13, 14},
    "twitter": {8, 9, 10, 11, 12, 17},
    "linkedin": {8, 9, 10, 11, 12},
    "gbp": {10, 11, 12, 13, 14, 15},
}

NUMERIC_FEATURE_NAMES = (
    "lengthFitScore",
    "hashtagFitScore",
    "hasQuestion",
    "hasCta",
    "hasUrl",
    "hasNumber",
    "emojiNorm",
    "wordCountLog",
    "hasImage",
    "hasVideo",
    "isCarousel",
    "isWeekend",
    "isPrimeHour",
    "hourSin",
    "hourCos",
    "daySin",
    "dayCos",
    "toneMatchScore",
    "gbpHasCta",
    "isGbpPromo",
)


def normalize_channel(channel: str | None) -> str:
    raw = str(channel or "instagram").strip().lower()
    if raw in ("x", "twitter/x"):
        return "twitter"
    if raw in ("google", "google_business", "google_business_profile"):
        return "gbp"
    if raw in SUPPORTED_CHANNELS:
        return raw
    return "instagram"


def is_video_url(url: str) -> bool:
    if not url:
        return False
    lower = str(url).strip().lower()
    return lower.startswith("data:video/") or bool(VIDEO_EXT_PATTERN.search(lower))


def infer_format(
    channel: str,
    media_urls: list | None = None,
    gbp_options: dict | None = None,
    format_override: str | None = None,
) -> str:
    ch = normalize_channel(channel)
    if format_override:
        fmt = str(format_override).strip().lower()
        if ch == "gbp" and fmt in VALID_GBP_FORMATS:
            return fmt
        if ch != "gbp" and fmt in VALID_SOCIAL_FORMATS:
            return fmt

    if ch == "gbp":
        topic = str((gbp_options or {}).get("topicType") or "STANDARD").strip().upper()
        mapping = {
            "STANDARD": "gbp_standard",
            "OFFER": "gbp_offer",
            "EVENT": "gbp_event",
            "ALERT": "gbp_alert",
        }
        return mapping.get(topic, "gbp_standard")

    urls = [u for u in (media_urls or []) if u]
    if not urls:
        return "text"
    if any(is_video_url(u) for u in urls):
        return "video"
    if len(urls) >= 2:
        return "carousel"
    return "single_image"


def parse_timestamp_utc(value) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=dt_timezone.utc)
        return value.astimezone(dt_timezone.utc)
    text = str(value).strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=dt_timezone.utc)
    return dt.astimezone(dt_timezone.utc)


def to_local_datetime(dt_utc: datetime | None, tz_name: str = "UTC") -> datetime:
    base = dt_utc or datetime.now(dt_timezone.utc)
    try:
        tz = ZoneInfo(tz_name or "UTC")
        return base.astimezone(tz)
    except Exception:
        return base.astimezone(dt_timezone.utc)


def time_bucket(hour: int) -> str:
    if hour < 6:
        return "night"
    if hour < 11:
        return "morning"
    if hour < 14:
        return "midday"
    if hour < 18:
        return "afternoon"
    if hour < 22:
        return "evening"
    return "late_evening"


def _range_fit_score(value: float, low: float, high: float, soft_span: float) -> float:
    if low <= value <= high:
        return 1.0
    dist = (low - value) if value < low else (value - high)
    return round(max(0.0, math.exp(-dist / max(soft_span, 1.0))), 4)


def _extract_body_and_media(item: dict) -> tuple[str, list, list, dict, str, float]:
    content = item.get("content") if isinstance(item.get("content"), dict) else {}
    body = item.get("body")
    if body is None:
        body = content.get("body", "")
    body = str(body or "")

    media_urls = item.get("mediaUrls")
    if media_urls is None:
        media_urls = content.get("mediaUrls", [])
    media_urls = list(media_urls) if isinstance(media_urls, list) else []

    hashtags = item.get("hashtags")
    if hashtags is None:
        hashtags = content.get("hashtags", [])
    hashtags = list(hashtags) if isinstance(hashtags, list) else []

    ai_meta = item.get("aiMetadata") if isinstance(item.get("aiMetadata"), dict) else {}
    gbp_options = item.get("gbpOptions") or ai_meta.get("gbpOptions") or {}
    if not isinstance(gbp_options, dict):
        gbp_options = {}

    origin = str(item.get("origin") or "manual").strip().lower()
    if origin not in ("manual", "campaign", "opportunity"):
        origin = "manual"

    guardrails = ai_meta.get("guardrails") if isinstance(ai_meta.get("guardrails"), dict) else {}
    tone_info = guardrails.get("tone") if isinstance(guardrails.get("tone"), dict) else {}
    raw_tone = item.get("toneMatchScore")
    if raw_tone is None:
        raw_tone = tone_info.get("score")
    try:
        tone_score = float(raw_tone) if raw_tone is not None else 0.8
    except (TypeError, ValueError):
        tone_score = 0.8
    tone_score = max(0.0, min(1.0, tone_score))

    return body, media_urls, hashtags, gbp_options, origin, tone_score


def extract_features(
    item: dict,
    *,
    channel: str | None = None,
    scheduled_at=None,
    timezone: str = "UTC",
    channel_historical_mean: float | None = None,
    format_override: str | None = None,
) -> dict:
    """Extract a deterministic feature snapshot dict from a draft or historical post."""
    ch = normalize_channel(channel or item.get("channel"))
    body, media_urls, explicit_tags, gbp_options, origin, tone_score = _extract_body_and_media(
        item
    )

    body_stripped = body.strip()
    inline_tags = HASHTAG_PATTERN.findall(body_stripped)
    all_tags = set(t.lstrip("#").lower() for t in explicit_tags if str(t).strip())
    all_tags.update(t.lower() for t in inline_tags)

    words = re.findall(r"[A-Za-z0-9']+", body_stripped)
    word_count = len(words)
    char_count = len(body_stripped)
    avg_word_len = round(sum(len(w) for w in words) / word_count, 3) if word_count else 0.0
    sentences = [s for s in re.split(r"[.!?]+", body_stripped) if s.strip()]
    sentence_count = len(sentences)
    line_break_count = body_stripped.count("\n")

    hashtag_count = len(all_tags)
    emoji_count = len(EMOJI_PATTERN.findall(body_stripped))
    exclamation_count = body_stripped.count("!")
    question_count = body_stripped.count("?")
    has_question = 1 if question_count > 0 else 0
    has_cta = 1 if CTA_PATTERN.search(body_stripped) else 0
    has_url = 1 if URL_PATTERN.search(body_stripped) else 0
    has_number = 1 if re.search(r"\d", body_stripped) else 0

    low_len, high_len = CHANNEL_IDEAL_LENGTH[ch]
    length_fit = _range_fit_score(char_count, low_len, high_len, soft_span=max(low_len, 120))
    if char_count == 0:
        length_fit = 0.1

    low_tag, high_tag = CHANNEL_IDEAL_HASHTAGS[ch]
    hashtag_fit = _range_fit_score(hashtag_count, low_tag, high_tag, soft_span=3.0)

    fmt = infer_format(
        ch,
        media_urls=media_urls,
        gbp_options=gbp_options,
        format_override=format_override,
    )

    if format_override and ch != "gbp":
        has_image = 1 if fmt in ("single_image", "carousel") else 0
        has_video = 1 if fmt == "video" else 0
        is_carousel = 1 if fmt == "carousel" else 0
        media_count = (
            2 if fmt == "carousel" else (1 if fmt in ("single_image", "video") else 0)
        )
    else:
        media_count = len([u for u in media_urls if u])
        has_video = 1 if any(is_video_url(u) for u in media_urls if u) else 0
        is_carousel = 1 if (ch != "gbp" and fmt == "carousel") else 0
        has_image = 1 if (media_count > 0 and not has_video) else 0

    ts_source = (
        scheduled_at
        if scheduled_at is not None
        else (item.get("scheduledAt") or item.get("publishedAt"))
    )
    dt_utc = parse_timestamp_utc(ts_source)
    dt_local = to_local_datetime(dt_utc, timezone)
    day_of_week = dt_local.weekday()
    hour_of_day = dt_local.hour
    is_weekend = 1 if day_of_week >= 5 else 0
    is_prime_hour = 1 if hour_of_day in PRIME_HOURS_BY_CHANNEL[ch] else 0

    cta_action = (gbp_options.get("callToAction") or {}).get("actionType")
    gbp_has_cta = 1 if (ch == "gbp" and cta_action) else 0
    gbp_topic_type = (
        fmt.replace("gbp_", "").upper() if ch == "gbp" else None
    )

    return {
        "featureSchemaVersion": FEATURE_SCHEMA_VERSION,
        "channel": ch,
        "format": fmt,
        "charCount": char_count,
        "wordCount": word_count,
        "avgWordLength": avg_word_len,
        "sentenceCount": sentence_count,
        "lineBreakCount": line_break_count,
        "hashtagCount": hashtag_count,
        "hashtagFitScore": hashtag_fit,
        "emojiCount": emoji_count,
        "exclamationCount": exclamation_count,
        "questionCount": question_count,
        "hasQuestion": has_question,
        "hasCta": has_cta,
        "hasUrl": has_url,
        "hasNumber": has_number,
        "lengthFitScore": length_fit,
        "mediaCount": media_count,
        "hasImage": has_image,
        "hasVideo": has_video,
        "isCarousel": is_carousel,
        "dayOfWeek": day_of_week,
        "hourOfDay": hour_of_day,
        "isWeekend": is_weekend,
        "isPrimeHour": is_prime_hour,
        "timeBucket": time_bucket(hour_of_day),
        "timezone": timezone or "UTC",
        "origin": origin,
        "toneMatchScore": round(tone_score, 4),
        "gbpHasCta": gbp_has_cta,
        "gbpTopicType": gbp_topic_type,
        "channelHistoricalMean": (
            round(float(channel_historical_mean), 4)
            if channel_historical_mean is not None
            else None
        ),
    }


def vectorize_features(snapshot: dict) -> list[float]:
    """Map a featureSnapshot deterministically to the numeric vector for Ridge."""
    hour = float(snapshot.get("hourOfDay") or 0)
    day = float(snapshot.get("dayOfWeek") or 0)
    hour_rad = 2.0 * math.pi * (hour / 24.0)
    day_rad = 2.0 * math.pi * (day / 7.0)
    emoji_norm = min(float(snapshot.get("emojiCount") or 0), 6.0) / 6.0
    word_count_log = math.log1p(max(float(snapshot.get("wordCount") or 0), 0.0))
    is_gbp_promo = 1.0 if snapshot.get("format") in ("gbp_offer", "gbp_event") else 0.0
    raw_tone = snapshot.get("toneMatchScore")
    tone_match = 0.8 if raw_tone is None else float(raw_tone)

    return [
        float(snapshot.get("lengthFitScore") or 0.0),
        float(snapshot.get("hashtagFitScore") or 0.0),
        float(snapshot.get("hasQuestion") or 0.0),
        float(snapshot.get("hasCta") or 0.0),
        float(snapshot.get("hasUrl") or 0.0),
        float(snapshot.get("hasNumber") or 0.0),
        round(emoji_norm, 6),
        round(word_count_log, 6),
        float(snapshot.get("hasImage") or 0.0),
        float(snapshot.get("hasVideo") or 0.0),
        float(snapshot.get("isCarousel") or 0.0),
        float(snapshot.get("isWeekend") or 0.0),
        float(snapshot.get("isPrimeHour") or 0.0),
        round(math.sin(hour_rad), 6),
        round(math.cos(hour_rad), 6),
        round(math.sin(day_rad), 6),
        round(math.cos(day_rad), 6),
        tone_match,
        float(snapshot.get("gbpHasCta") or 0.0),
        is_gbp_promo,
    ]
