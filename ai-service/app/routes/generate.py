from flask import Blueprint, request, jsonify

from app.services.content_generator import (
    generate_caption,
    generate_hashtags,
    repurpose_content,
    generate_variants,
    generate_campaign_plan,
)
from app.services.llm_providers import (
    PRIMARY_PROVIDER_IDS,
    get_available_models,
    normalize_model_provider,
)

generate_bp = Blueprint("generate", __name__)

ALLOWED_CHANNELS = ["twitter", "linkedin", "instagram", "facebook", "gbp"]
MAX_IDEA_LENGTH = 5000


def _extract_routing_params(payload: dict):
    """Parse and validate optional model routing fields from a JSON payload."""
    raw_provider = payload.get("modelProvider")
    model_provider = normalize_model_provider(raw_provider)
    selection_mode = payload.get("selectionMode")
    if selection_mode not in ("round_robin", "manual"):
        selection_mode = None
    raw_fallbacks = payload.get("fallbackProviders")
    fallback_providers = raw_fallbacks if isinstance(raw_fallbacks, list) else None
    return model_provider, selection_mode, fallback_providers


@generate_bp.get("/models")
def list_models():
    return jsonify(
        models=get_available_models(),
        order=list(PRIMARY_PROVIDER_IDS),
    )


@generate_bp.post("/caption")
def caption():
    payload = request.get_json(silent=True) or {}
    topic = payload.get("topic")
    platform = payload.get("platform", "instagram")
    tone = payload.get("tone", "casual")
    business_profile = payload.get("businessProfile")

    if not topic:
        return jsonify(error="`topic` is required"), 400

    try:
        model_provider, selection_mode, fallback_providers = _extract_routing_params(payload)
    except ValueError as err:
        return jsonify(error=str(err)), 400

    result = generate_caption(
        topic=topic,
        platform=platform,
        tone=tone,
        model_provider=model_provider,
        selection_mode=selection_mode,
        fallback_providers=fallback_providers,
        business_profile=business_profile,
        performance_context=payload.get("performanceContext"),
    )
    return jsonify(result)


@generate_bp.post("/hashtags")
def hashtags():
    payload = request.get_json(silent=True) or {}
    content = payload.get("content")
    platform = payload.get("platform", "instagram")
    max_tags = payload.get("maxTags", 10)

    if not content:
        return jsonify(error="`content` is required"), 400

    try:
        model_provider, selection_mode, fallback_providers = _extract_routing_params(payload)
    except ValueError as err:
        return jsonify(error=str(err)), 400

    result = generate_hashtags(
        content=content,
        platform=platform,
        max_tags=int(max_tags),
        model_provider=model_provider,
        selection_mode=selection_mode,
        fallback_providers=fallback_providers,
    )
    return jsonify(result)


@generate_bp.post("/repurpose")
def repurpose():
    payload = request.get_json(silent=True) or {}
    content = payload.get("content")
    source_platform = payload.get("sourcePlatform", "twitter")
    target_platforms = payload.get("targetPlatforms", [])

    if not content or not target_platforms:
        return jsonify(error="`content` and `targetPlatforms` are required"), 400

    try:
        model_provider, selection_mode, fallback_providers = _extract_routing_params(payload)
    except ValueError as err:
        return jsonify(error=str(err)), 400

    result = repurpose_content(
        content=content,
        source_platform=source_platform,
        target_platforms=target_platforms,
        model_provider=model_provider,
        selection_mode=selection_mode,
        fallback_providers=fallback_providers,
    )
    return jsonify(result)


@generate_bp.post("/variants")
def variants():
    payload = request.get_json(silent=True) or {}
    idea = payload.get("idea") or payload.get("topic")

    if not idea or not isinstance(idea, str) or not idea.strip():
        return jsonify(error="`idea` or `topic` is required"), 400

    idea = idea.strip()
    if len(idea) > MAX_IDEA_LENGTH:
        return jsonify(error=f"Idea exceeds limit of {MAX_IDEA_LENGTH} characters"), 400

    raw_channels = payload.get("channels")
    if isinstance(raw_channels, list):
        if len(raw_channels) == 0:
            return jsonify(error="At least one target channel is required"), 400
        seen = set()
        channels = []
        for ch in raw_channels:
            if isinstance(ch, str):
                c = ch.lower().strip()
                if c == "google_business":
                    c = "gbp"
                if c in ALLOWED_CHANNELS and c not in seen:
                    seen.add(c)
                    channels.append(c)
        if not channels:
            return jsonify(
                error="None of the requested channels are supported",
                supportedChannels=ALLOWED_CHANNELS,
            ), 400
    else:
        channels = ["instagram", "facebook"]

    try:
        model_provider, selection_mode, fallback_providers = _extract_routing_params(payload)
    except ValueError as err:
        return jsonify(error=str(err)), 400

    tone = payload.get("tone", "casual")
    business_profile = payload.get("businessProfile")
    source_post = payload.get("sourcePost")

    result = generate_variants(
        idea=idea,
        channels=channels,
        tone=tone,
        business_profile=business_profile,
        source_post=source_post,
        performance_context=payload.get("performanceContext"),
        model_provider=model_provider,
        selection_mode=selection_mode,
        fallback_providers=fallback_providers,
    )
    return jsonify(result)


@generate_bp.post("/campaign-plan")
def campaign_plan():
    payload = request.get_json(silent=True) or {}
    goal = payload.get("goal")

    if not goal or not isinstance(goal, str) or not goal.strip():
        return jsonify(error="`goal` is required"), 400

    goal = goal.strip()
    if len(goal) > 2000:
        return jsonify(error="Goal exceeds limit of 2000 characters"), 400

    raw_channels = payload.get("channels")
    if isinstance(raw_channels, list):
        if len(raw_channels) == 0:
            return jsonify(error="At least one target channel is required"), 400
        seen = set()
        channels = []
        for ch in raw_channels:
            if isinstance(ch, str):
                c = ch.lower().strip()
                if c == "google_business":
                    c = "gbp"
                if c in ALLOWED_CHANNELS and c not in seen:
                    seen.add(c)
                    channels.append(c)
        if not channels:
            return jsonify(
                error="None of the requested channels are supported",
                supportedChannels=ALLOWED_CHANNELS,
            ), 400
    else:
        channels = ["instagram", "facebook"]

    raw_slots = payload.get("slots")
    max_posts_cap = 60 if isinstance(raw_slots, list) and len(raw_slots) > 0 else 30

    total_posts = payload.get("totalPosts", payload.get("postsPerWeek", 5))
    try:
        total_posts = max(1, min(int(total_posts), max_posts_cap))
    except Exception:
        return jsonify(error="`totalPosts` must be a valid integer"), 400

    try:
        model_provider, selection_mode, fallback_providers = _extract_routing_params(payload)
    except ValueError as err:
        return jsonify(error=str(err)), 400

    result = generate_campaign_plan(
        goal=goal,
        channels=channels,
        start_date=payload.get("startDate"),
        end_date=payload.get("endDate"),
        total_posts=total_posts,
        tone=payload.get("tone", "professional"),
        business_profile=payload.get("businessProfile"),
        name=payload.get("name"),
        notes=payload.get("notes"),
        slots=raw_slots if isinstance(raw_slots, list) else None,
        performance_context=payload.get("performanceContext"),
        model_provider=model_provider,
        selection_mode=selection_mode,
        fallback_providers=fallback_providers,
    )
    return jsonify(result)
