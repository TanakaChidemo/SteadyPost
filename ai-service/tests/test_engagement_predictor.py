from datetime import datetime, timedelta, timezone

from app.services.engagement_predictor import (
    PRIOR_MODEL_VERSION,
    RIDGE_MODEL_VERSION,
    compute_engagement_score,
    predict_engagement,
)


def _make_history(count: int = 16, channel: str = "instagram"):
    base_dt = datetime(2026, 9, 1, 12, 0, tzinfo=timezone.utc)
    items = []
    for i in range(count):
        is_carousel = i % 2 == 0
        has_cta = i % 3 != 0
        pub = base_dt + timedelta(days=i * 2, hours=(12 if is_carousel else 2))
        body = (
            "Fresh seasonal specials ready now! Order today or comment your pick? "
            "#bakery #local #fresh #special"
            if has_cta
            else "Quick update."
        )
        media = ["https://cdn.test/1.jpg", "https://cdn.test/2.jpg"] if is_carousel else []
        score = 45.0 + (35.0 if is_carousel else 0.0) + (18.0 if has_cta else 0.0) + (i % 5)
        items.append(
            {
                "id": f"post_{i}",
                "channel": channel,
                "body": body,
                "mediaUrls": media,
                "publishedAt": pub.isoformat().replace("+00:00", "Z"),
                "actualScore": score,
            }
        )
    return items


def test_compute_engagement_score_matches_canonical_formula():
    score = compute_engagement_score(
        {"likes": 20, "comments": 5, "shares": 4, "clicks": 10, "reach": 400}
    )
    # 20*1 + 5*2 + 4*3 + 10*1.5 + round(400*0.05) = 20 + 10 + 12 + 15 + 20 = 77
    assert score == 77.0


def test_cold_start_uses_prior_model_and_returns_recommendations():
    draft = {
        "channel": "instagram",
        "body": "Trying a new latte blend this morning! Which roast do you prefer? #coffee #local",
        "mediaUrls": ["https://cdn.test/latte.jpg"],
    }
    res = predict_engagement(
        draft,
        history=[],
        scheduled_at="2026-11-20T12:00:00Z",
        timezone="UTC",
    )

    assert res["modelVersion"] == PRIOR_MODEL_VERSION
    assert res["coldStart"] is True
    assert res["confidence"] == "low"
    assert res["predictedScore"] > 0
    assert 5 <= res["normalizedScore"] <= 99
    assert "featureSnapshot" in res
    assert res["recommendedFormat"] in ("text", "single_image", "carousel", "video")
    assert len(res["recommendedTimeSlots"]) == 3


def test_ridge_activates_with_history_and_is_reproducible():
    history = _make_history(count=18, channel="instagram")
    draft_strong = {
        "channel": "instagram",
        "body": "New autumn pastry box just dropped! Order today or comment your favorite? "
                "#bakery #autumn #local #pastry",
        "mediaUrls": ["https://cdn.test/a.jpg", "https://cdn.test/b.jpg"],
    }
    draft_weak = {
        "channel": "instagram",
        "body": "Open.",
        "mediaUrls": [],
    }
    ref = "2026-11-25T12:00:00Z"

    res1 = predict_engagement(draft_strong, history=history, reference_time=ref)
    res2 = predict_engagement(draft_strong, history=history, reference_time=ref)
    res_weak = predict_engagement(draft_weak, history=history, reference_time=ref)

    assert res1 == res2
    assert res1["modelVersion"] == RIDGE_MODEL_VERSION
    assert res1["coldStart"] is False
    assert res1["predictedScore"] > res_weak["predictedScore"]


def test_future_posts_never_leak_into_training():
    history = _make_history(count=12, channel="instagram")
    # Append extreme future outlier posts after reference_time
    future_posts = [
        {
            "id": f"future_{i}",
            "channel": "instagram",
            "body": "Viral post from the future",
            "mediaUrls": [],
            "publishedAt": f"2026-12-{10 + i:02d}T12:00:00Z",
            "actualScore": 50000.0,
        }
        for i in range(5)
    ]
    draft = {
        "channel": "instagram",
        "body": "Order our weekend special! #bakery #local #special",
        "mediaUrls": ["https://cdn.test/1.jpg"],
    }
    ref = "2026-11-20T12:00:00Z"

    clean = predict_engagement(draft, history=history, reference_time=ref)
    with_future = predict_engagement(
        draft, history=history + future_posts, reference_time=ref
    )

    assert clean["predictedScore"] == with_future["predictedScore"]
    assert clean["baselineScore"] == with_future["baselineScore"]
    assert clean["historySampleCount"] == with_future["historySampleCount"]
