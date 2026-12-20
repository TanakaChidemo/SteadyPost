from flask import Blueprint, jsonify, request

from app.services.engagement_predictor import predict_engagement
from app.services.evaluation import (
    evaluate_time_split,
    evaluate_timing_recommendations,
)

predict_bp = Blueprint("predict", __name__)


@predict_bp.post("/engagement")
def engagement_endpoint():
    data = request.get_json(silent=True) or {}
    draft = data.get("draft")
    if not isinstance(draft, dict):
        # Also allow flat payload { body, channel, mediaUrls, hashtags, ... }
        draft = data

    body = str(draft.get("body") or (draft.get("content") or {}).get("body") or "")
    media_urls = (
        draft.get("mediaUrls")
        or (draft.get("content") or {}).get("mediaUrls")
        or []
    )
    if not body.strip() and not media_urls:
        return jsonify(error="draft body or mediaUrls is required"), 400

    history = data.get("history")
    if history is not None and not isinstance(history, list):
        return jsonify(error="history must be a list"), 400

    result = predict_engagement(
        draft,
        channel=data.get("channel") or draft.get("channel"),
        scheduled_at=data.get("scheduledAt") or draft.get("scheduledAt"),
        timezone=data.get("timezone") or "UTC",
        history=history or [],
        reference_time=data.get("referenceTime"),
        include_recommendations=bool(data.get("includeRecommendations", True)),
        model_version=data.get("modelVersion"),
    )
    return jsonify(result)


@predict_bp.post("/evaluate")
def evaluate_endpoint():
    data = request.get_json(silent=True) or {}
    history = data.get("history")
    if not isinstance(history, list):
        return jsonify(error="history must be a list of historical posts"), 400

    train_ratio = float(data.get("trainRatio", 0.7))
    if not (0.2 <= train_ratio <= 0.9):
        return jsonify(error="trainRatio must be between 0.2 and 0.9"), 400

    timezone = data.get("timezone") or "UTC"
    model_version = data.get("modelVersion")
    walk_forward = bool(data.get("walkForward", True))

    prediction_eval = evaluate_time_split(
        history,
        train_ratio=train_ratio,
        timezone=timezone,
        model_version=model_version,
        walk_forward=walk_forward,
    )

    fixed_slot = data.get("fixedSlot")
    if isinstance(fixed_slot, (list, tuple)) and len(fixed_slot) == 2:
        fixed_slot_tuple = (int(fixed_slot[0]), int(fixed_slot[1]))
    else:
        fixed_slot_tuple = (2, 10)

    timing_eval = evaluate_timing_recommendations(
        history,
        channel=data.get("channel"),
        fixed_slot=fixed_slot_tuple,
        timezone=timezone,
    )

    return jsonify(
        predictionEvaluation=prediction_eval,
        timingEvaluation=timing_eval,
    )
