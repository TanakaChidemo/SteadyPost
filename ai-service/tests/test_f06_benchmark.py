"""F06 Acceptance Bar Benchmark (Evaluation Plan).

Verifies both halves of the Trello #19 evaluation plan:
1. Error (MAE, RMSE) and rank correlation (Spearman rho, Kendall tau) between
   predicted and actual engagement vs. the account's own past average baseline,
   strictly using a chronological (time-based) train/test split.
2. Timing recommendation evaluated separately against a fixed weekly slot on
   matched chronological SMB persona datasets.
"""

from datetime import datetime, timedelta, timezone
import random

from app.services.engagement_predictor import (
    PRIOR_MODEL_VERSION,
    RIDGE_MODEL_VERSION,
)
from app.services.evaluation import (
    evaluate_time_split,
    evaluate_timing_recommendations,
)


def _generate_persona_history(
    *,
    seed: int,
    channel: str,
    base_engagement: float,
    best_days: tuple[int, ...],
    best_hours: tuple[int, ...],
    count: int = 72,
) -> list[dict]:
    """Deterministic chronological post history for an SMB persona."""
    rng = random.Random(seed)
    start = datetime(2026, 3, 2, 0, 0, tzinfo=timezone.utc)  # Monday
    candidate_hours = (8, 10, 12, 14, 16, 18, 20)
    posts = []

    for idx in range(count):
        day_offset = idx * 2 + rng.choice((0, 1))
        hour = rng.choice(candidate_hours)
        pub_dt = start + timedelta(days=day_offset, hours=hour)
        dow = pub_dt.weekday()

        # Draw realistic content & format attributes
        if channel == "gbp":
            topic = rng.choice(("STANDARD", "OFFER", "EVENT", "ALERT"))
            media_urls = ["https://cdn.test/shop.jpg"] if rng.random() < 0.7 else []
            gbp_opts = {
                "topicType": topic,
                "callToAction": {"actionType": "BOOK"} if rng.random() < 0.6 else {},
            }
            fmt_lift = {"OFFER": 28.0, "EVENT": 16.0, "STANDARD": 2.0, "ALERT": -6.0}[topic]
        else:
            fmt_choice = rng.choice(("text", "single_image", "carousel", "video"))
            if fmt_choice == "text":
                media_urls = []
                fmt_lift = -12.0
            elif fmt_choice == "single_image":
                media_urls = ["https://cdn.test/p1.jpg"]
                fmt_lift = 4.0
            elif fmt_choice == "carousel":
                media_urls = ["https://cdn.test/p1.jpg", "https://cdn.test/p2.jpg"]
                fmt_lift = 24.0
            else:
                media_urls = ["https://cdn.test/clip.mp4"]
                fmt_lift = 19.0
            gbp_opts = None

        has_cta = rng.random() < 0.55
        has_question = rng.random() < 0.45
        good_length = rng.random() < 0.65

        if good_length:
            body = (
                "Behind the scenes with our team preparing this week's customer favorites "
                "using locally sourced ingredients and handcrafted detail."
            )
        else:
            body = "Update."

        if has_question:
            body += " Which option would you pick?"
        if has_cta:
            body += " Book or order via our link today!"

        tags = ["#local", "#smallbusiness", "#featured"] if good_length else []
        slot_lift = 22.0 if (dow in best_days and hour in best_hours) else (
            6.0 if (dow in best_days or hour in best_hours) else -8.0
        )

        # True engagement = account base + content/format/timing effects + noise
        noise = rng.gauss(0.0, base_engagement * 0.09)
        actual = max(
            5.0,
            round(
                base_engagement
                + fmt_lift
                + (14.0 if has_cta else -3.0)
                + (10.0 if has_question else 0.0)
                + (12.0 if good_length else -10.0)
                + slot_lift
                + noise,
                2,
            ),
        )

        posts.append(
            {
                "id": f"{channel}_{seed}_{idx}",
                "channel": channel,
                "body": body,
                "mediaUrls": media_urls,
                "hashtags": tags,
                "aiMetadata": {"gbpOptions": gbp_opts} if gbp_opts else {},
                "publishedAt": pub_dt.isoformat().replace("+00:00", "Z"),
                "actualScore": actual,
            }
        )

    return posts


def test_f06_time_based_prediction_and_timing_benchmark():
    personas = [
        (
            "Neighborhood Coffee Shop (Instagram)",
            _generate_persona_history(
                seed=101,
                channel="instagram",
                base_engagement=85.0,
                best_days=(1, 2, 3),
                best_hours=(12, 18),
                count=72,
            ),
            (0, 8),  # Fixed weekly slot baseline: Monday 08:00
        ),
        (
            "B2B Consulting Studio (LinkedIn)",
            _generate_persona_history(
                seed=202,
                channel="linkedin",
                base_engagement=70.0,
                best_days=(1, 2, 3),
                best_hours=(8, 10),
                count=72,
            ),
            (5, 18),  # Fixed weekly slot baseline: Saturday 18:00
        ),
        (
            "Local Home Services (GBP)",
            _generate_persona_history(
                seed=303,
                channel="gbp",
                base_engagement=55.0,
                best_days=(3, 4, 5),
                best_hours=(10, 12, 14),
                count=72,
            ),
            (0, 20),  # Fixed weekly slot baseline: Monday 20:00
        ),
    ]

    lines = [
        "",
        "====================================================================",
        "        F06 ENGAGEMENT PREDICTION BENCHMARK (ACCEPTANCE BAR)        ",
        "====================================================================",
    ]

    for label, history, fixed_slot in personas:
        ridge_eval = evaluate_time_split(
            history, train_ratio=0.7, model_version=RIDGE_MODEL_VERSION
        )
        prior_eval = evaluate_time_split(
            history, train_ratio=0.7, model_version=PRIOR_MODEL_VERSION
        )
        timing_eval = evaluate_timing_recommendations(
            history, fixed_slot=fixed_slot, train_ratio=0.6, top_k=3
        )

        # 1. Strict chronological split (zero leakage)
        assert ridge_eval["sufficientData"] is True
        assert ridge_eval["temporalBoundary"]["leakageFree"] is True
        assert ridge_eval["temporalBoundary"]["trainEnd"] <= (
            ridge_eval["temporalBoundary"]["testStart"]
        )

        # 2. Personalized Ridge beats account-average baseline on MAE, RMSE & rank
        assert ridge_eval["improvement"]["beatsBaselineMae"] is True
        assert ridge_eval["improvement"]["beatsBaselineRmse"] is True
        assert ridge_eval["model"]["spearmanRho"] > 0.45
        assert ridge_eval["model"]["kendallTau"] > 0.30

        # 3. Ridge improves over cold-start prior once history exists
        assert ridge_eval["model"]["mae"] < prior_eval["model"]["mae"]

        # 4. Separate timing evaluation beats fixed weekly slot
        assert timing_eval["sufficientData"] is True
        assert timing_eval["beatsFixedSlot"] is True
        assert timing_eval["liftVsFixedSlotPct"] > 0.0

        lines.extend(
            [
                f"[{label}] (train={ridge_eval['sampleCounts']['train']}, "
                f"test={ridge_eval['sampleCounts']['test']})",
                f"  Baseline (Account Avg) : MAE={ridge_eval['baseline']['mae']:.2f} | "
                f"RMSE={ridge_eval['baseline']['rmse']:.2f} | "
                f"Spearman={ridge_eval['baseline']['spearmanRho']:.3f}",
                f"  Prior (f06-prior-v1)   : MAE={prior_eval['model']['mae']:.2f} | "
                f"RMSE={prior_eval['model']['rmse']:.2f} | "
                f"Spearman={prior_eval['model']['spearmanRho']:.3f}",
                f"  Ridge (f06-ridge-v1)   : MAE={ridge_eval['model']['mae']:.2f} "
                f"(-{ridge_eval['improvement']['maeReductionPct']:.1f}%) | "
                f"RMSE={ridge_eval['model']['rmse']:.2f} | "
                f"Spearman={ridge_eval['model']['spearmanRho']:.3f} | "
                f"Kendall={ridge_eval['model']['kendallTau']:.3f}",
                f"  Timing vs Fixed Slot   : RecMean={timing_eval['recommendedMeanEngagement']} "
                f"vs FixedMean={timing_eval['fixedSlot']['meanEngagement']} "
                f"(+{timing_eval['liftVsFixedSlotPct']:.1f}%)",
                "--------------------------------------------------------------------",
            ]
        )

    lines.append("====================================================================")
    print("\n".join(lines))
