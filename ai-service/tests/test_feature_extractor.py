from app.services.feature_extractor import (
    FEATURE_SCHEMA_VERSION,
    NUMERIC_FEATURE_NAMES,
    extract_features,
    infer_format,
    normalize_channel,
    vectorize_features,
)


def test_normalize_channel_aliases():
    assert normalize_channel("Instagram") == "instagram"
    assert normalize_channel("x") == "twitter"
    assert normalize_channel("google_business") == "gbp"
    assert normalize_channel("unknown-net") == "instagram"


def test_infer_format_social_and_gbp():
    assert infer_format("instagram", []) == "text"
    assert infer_format("instagram", ["https://cdn.test/img1.jpg"]) == "single_image"
    assert infer_format(
        "instagram", ["https://cdn.test/1.jpg", "https://cdn.test/2.jpg"]
    ) == "carousel"
    assert infer_format("instagram", ["https://cdn.test/reel.mp4"]) == "video"
    assert infer_format("gbp", [], {"topicType": "OFFER"}) == "gbp_offer"
    assert infer_format("gbp", [], {"topicType": "EVENT"}) == "gbp_event"
    assert infer_format("gbp", [], None) == "gbp_standard"


def test_extract_features_deterministic_and_complete():
    draft = {
        "channel": "instagram",
        "body": "Fresh croissants out of the oven! Which flavor is your favorite? "
                "Visit us today #bakery #croissants #fresh",
        "mediaUrls": ["https://cdn.test/a.jpg", "https://cdn.test/b.jpg"],
        "hashtags": ["#localcoffee"],
        "origin": "campaign",
        "aiMetadata": {"guardrails": {"tone": {"score": 0.91}}},
    }
    snap1 = extract_features(
        draft,
        scheduled_at="2026-11-18T17:00:00Z",
        timezone="UTC",
        channel_historical_mean=72.5,
    )
    snap2 = extract_features(
        draft,
        scheduled_at="2026-11-18T17:00:00Z",
        timezone="UTC",
        channel_historical_mean=72.5,
    )

    assert snap1 == snap2
    assert snap1["featureSchemaVersion"] == FEATURE_SCHEMA_VERSION
    assert snap1["format"] == "carousel"
    assert snap1["hasQuestion"] == 1
    assert snap1["hasCta"] == 1
    assert snap1["hashtagCount"] == 4
    assert snap1["isCarousel"] == 1
    assert snap1["toneMatchScore"] == 0.91
    assert snap1["channelHistoricalMean"] == 72.5

    vec = vectorize_features(snap1)
    assert len(vec) == len(NUMERIC_FEATURE_NAMES)
    assert all(isinstance(v, float) for v in vec)


def test_vectorize_preserves_zero_tone_match_score():
    tone_idx = NUMERIC_FEATURE_NAMES.index("toneMatchScore")
    vec_zero = vectorize_features({"toneMatchScore": 0.0})
    vec_none = vectorize_features({"toneMatchScore": None})
    vec_missing = vectorize_features({})

    assert vec_zero[tone_idx] == 0.0
    assert vec_none[tone_idx] == 0.8
    assert vec_missing[tone_idx] == 0.8


def test_gbp_format_override_preserves_attached_photo():
    draft = {
        "channel": "gbp",
        "body": "Spring tune-up special — book online today!",
        "mediaUrls": ["https://cdn.test/van.jpg"],
        "aiMetadata": {"gbpOptions": {"topicType": "STANDARD"}},
    }
    base_snap = extract_features(draft, scheduled_at="2026-11-18T12:00:00Z")
    override_std = extract_features(
        draft, scheduled_at="2026-11-18T12:00:00Z", format_override="gbp_standard"
    )
    override_offer = extract_features(
        draft, scheduled_at="2026-11-18T12:00:00Z", format_override="gbp_offer"
    )

    assert base_snap["hasImage"] == 1
    assert base_snap["mediaCount"] == 1
    assert override_std["hasImage"] == 1
    assert override_std["mediaCount"] == 1
    assert override_offer["hasImage"] == 1
    assert override_offer["mediaCount"] == 1
    assert override_offer["format"] == "gbp_offer"
