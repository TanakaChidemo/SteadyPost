import json
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from dotenv import load_dotenv

from app.services.llm_providers import (
    create_client,
    execute_with_failover,
    is_provider_configured,
    PRIMARY_PROVIDER_IDS,
)

# The app works in English. Without this, a topic, business profile or source
# post in another language (e.g. text prefilled from a foreign-language
# website) leads the model to answer in that language.
LANGUAGE_RULE = (
    " Write in English, even if the topic, business details or source text "
    "are in another language."
)

load_dotenv()

PLATFORM_CONSTRAINTS = {
    "twitter": "under 280 characters, punchy, no more than 2 hashtags",
    "instagram": "warm and visual, 1-3 short paragraphs, hashtag-friendly",
    "linkedin": "professional tone, value-driven, 2-4 short paragraphs",
    "facebook": "conversational, encourages comments, moderate length",
    "gbp": "concise local update under 1500 characters, clear customer benefit and call-to-action",
}


def _get_active_model_and_client():
    """Return the first configured (client, model_name, provider_name) tuple (legacy helper)."""
    for pid in (*PRIMARY_PROVIDER_IDS, "openai"):
        if is_provider_configured(pid):
            try:
                client, model, _label = create_client(pid)
                return client, model, pid
            except Exception:
                continue
    return None, None, None


def _local_template_caption(topic: str, platform: str = "instagram", tone: str = "casual") -> str:
    if platform == "twitter":
        return (
            f"🚀 {topic}\n\nKey takeaway: Focus on high-leverage outcomes and daily "
            "consistency.\n\n#Growth #Tech"
        )
    elif platform == "linkedin":
        return (
            f"Perspective on {topic}:\n\n1. Identify bottlenecks early\n"
            "2. Iterate rapidly based on data\n3. Build scalable distribution\n\n"
            "How is your organization approaching this?\n\n#Leadership #B2B #Innovation"
        )
    elif platform == "facebook":
        return (
            f"We are diving deep into {topic}! 💡 What has been your experience so far? "
            "Drop your insights below!"
        )
    elif platform == "gbp":
        return f"📍 {topic}\n\nVisit or message us today to learn more!"
    else:  # Instagram
        return (
            f"✨ Exploring {topic}\n\nTransforming ideas into high-impact results takes the "
            "right strategy and focus. Double tap if you agree! 💫\n\n#GrowthMindset "
            "#CreatorCommunity #Innovation #Strategy"
        )


def _format_profile_context(business_profile: dict | None) -> str:
    if not business_profile or not isinstance(business_profile, dict):
        return ""
    b_type = business_profile.get("businessType", "")
    b_aud = business_profile.get("audience", "")
    b_off = business_profile.get("offer", "")
    parts = []
    if b_type:
        parts.append(f"Business={b_type}")
    if b_aud:
        parts.append(f"Audience={b_aud}")
    if b_off:
        parts.append(f"Offer={b_off}")
    return f" Context: {', '.join(parts)}." if parts else ""


def _format_performance_context(
    performance_context: dict | None, channel: str | None = None
) -> str:
    if not performance_context or not isinstance(performance_context, dict):
        return ""
    if not performance_context.get("hasData"):
        return ""

    by_channel = performance_context.get("byChannel")
    if isinstance(by_channel, dict) and by_channel:
        norm_ch = _normalize_campaign_channel(channel) if channel else None
        if norm_ch and isinstance(by_channel.get(norm_ch), dict):
            return _format_performance_context(by_channel[norm_ch], channel=None)
        if not channel:
            sections = []
            for ch_name, ch_ctx in by_channel.items():
                if isinstance(ch_ctx, dict) and ch_ctx.get("hasData"):
                    ch_summary = str(ch_ctx.get("promptSummary") or "").strip()
                    if ch_summary:
                        sections.append(f"[{ch_name}]\n{ch_summary[:450]}")
            if sections:
                joined = "\n\n".join(sections)
                return f"\n\nPer-channel performance feedback (Plan -> Learn loop):\n{joined}"

    summary = str(performance_context.get("promptSummary") or "").strip()
    if summary:
        return f"\n\nWorkspace performance feedback (Plan -> Learn loop):\n{summary[:1200]}"
    top = performance_context.get("topPerformers") or []
    bottom = performance_context.get("bottomPerformers") or []
    lines = []
    if top:
        lines.append("Top performers to emulate:")
        for item in top[:3]:
            ex = str(item.get("excerpt") or item.get("body") or "")[:120]
            lines.append(f"- [{item.get('channel')}, score {item.get('actualScore')}] {ex}")
    if bottom:
        lines.append("Underperformers to avoid:")
        for item in bottom[:3]:
            ex = str(item.get("excerpt") or item.get("body") or "")[:120]
            lines.append(f"- [{item.get('channel')}, score {item.get('actualScore')}] {ex}")
    return ("\n\n" + "\n".join(lines)) if lines else ""


def generate_caption(
    topic: str,
    platform: str = "instagram",
    tone: str = "casual",
    model_provider: str | None = None,
    selection_mode: str | None = None,
    fallback_providers: list[str] | None = None,
    business_profile: dict | None = None,
    performance_context: dict | None = None,
) -> dict:
    constraint = PLATFORM_CONSTRAINTS.get(platform, "general social media best practices")
    profile_context = _format_profile_context(business_profile)
    perf_block = _format_performance_context(performance_context)
    messages = [
        {
            "role": "system",
            "content": (
                f"You are a social media copywriter. Write for {platform}: "
                f"{constraint}. Tone: {tone}.{profile_context}"
                f"{perf_block}" + LANGUAGE_RULE
            ),
        },
        {"role": "user", "content": f"Write a caption about: {topic}"},
    ]

    def _invoke(client, model_name, _provider_id, _label):
        res = client.chat.completions.create(
            model=model_name,
            messages=messages,
            temperature=0.8,
        )
        caption = (res.choices[0].message.content or "").strip()
        return caption or None

    caption, meta = execute_with_failover(
        _invoke,
        model_provider=model_provider,
        fallback_providers=fallback_providers,
        selection_mode=selection_mode,
    )

    if caption:
        candidate = {
            "provider": meta["provider"],
            "label": meta["label"],
            "model": meta["model"],
            "caption": caption,
            "status": "success",
            "error": None,
        }
        return {
            "platform": platform,
            "tone": tone,
            "caption": caption,
            "provider": meta["provider"],
            "label": meta["label"],
            "model": meta["model"],
            "requestedProvider": meta["requestedProvider"],
            "selectionMode": meta["selectionMode"],
            "fallbackUsed": meta["fallbackUsed"],
            "fallbackNotice": meta["fallbackNotice"],
            "attemptedProviders": meta["attemptedProviders"],
            "candidates": [candidate],
        }

    fallback_caption = _local_template_caption(topic, platform, tone)
    fallback_candidate = {
        "provider": "template",
        "label": "Template Fallback",
        "model": "local-template-fallback",
        "caption": fallback_caption,
        "status": "success",
        "error": None,
    }
    return {
        "platform": platform,
        "tone": tone,
        "caption": fallback_caption,
        "provider": "template",
        "label": "Template Fallback",
        "model": "local-template-fallback",
        "requestedProvider": meta["requestedProvider"],
        "selectionMode": meta["selectionMode"],
        "fallbackUsed": True,
        "fallbackNotice": meta["fallbackNotice"],
        "attemptedProviders": meta["attemptedProviders"],
        "candidates": [fallback_candidate],
    }


def generate_hashtags(
    content: str,
    platform: str = "instagram",
    max_tags: int = 10,
    model_provider: str | None = None,
    selection_mode: str | None = None,
    fallback_providers: list[str] | None = None,
) -> dict:
    def _invoke(client, model_name, _provider_id, _label):
        response = client.chat.completions.create(
            model=model_name,
            messages=[
                {
                    "role": "system",
                    "content": f"Generate up to {max_tags} relevant, non-generic hashtags "
                    f"for {platform}. Return only the hashtags, space-separated, no "
                    "explanation. Hashtags must be English words.",
                },
                {"role": "user", "content": content},
            ],
            temperature=0.6,
        )
        raw = (response.choices[0].message.content or "").strip()
        hashtags = re.findall(r"#\w+", raw)[:max_tags]
        return hashtags if hashtags else None

    hashtags, meta = execute_with_failover(
        _invoke,
        model_provider=model_provider,
        fallback_providers=fallback_providers,
        selection_mode=selection_mode,
    )

    if hashtags:
        return {
            "platform": platform,
            "hashtags": hashtags,
            "provider": meta["provider"],
            "label": meta["label"],
            "model": meta["model"],
            "requestedProvider": meta["requestedProvider"],
            "selectionMode": meta["selectionMode"],
            "fallbackUsed": meta["fallbackUsed"],
            "fallbackNotice": meta["fallbackNotice"],
            "attemptedProviders": meta["attemptedProviders"],
        }

    # Deterministic local fallback
    words = re.findall(r"[A-Za-z0-9]{4,}", content)
    derived = [f"#{w.capitalize()}" for w in words[:4]]
    defaults = [
        "#SocialMedia",
        "#ContentStrategy",
        "#DigitalMarketing",
        "#Growth",
        "#TechInnovation",
        "#CreatorEconomy",
        "#Productivity",
    ]
    unique_tags = list(dict.fromkeys(derived + defaults))[:max_tags]

    return {
        "platform": platform,
        "hashtags": unique_tags,
        "provider": "template",
        "label": "Template Fallback",
        "model": "local-ai-engine",
        "requestedProvider": meta["requestedProvider"],
        "selectionMode": meta["selectionMode"],
        "fallbackUsed": True,
        "fallbackNotice": meta["fallbackNotice"],
        "attemptedProviders": meta["attemptedProviders"],
    }


def repurpose_content(
    content: str,
    source_platform: str,
    target_platforms: list,
    model_provider: str | None = None,
    selection_mode: str | None = None,
    fallback_providers: list[str] | None = None,
) -> dict:
    def _invoke(client, model_name, _provider_id, _label):
        repurposed_map = {}
        for target in target_platforms:
            constraint = PLATFORM_CONSTRAINTS.get(target, "general social media best practices")
            response = client.chat.completions.create(
                model=model_name,
                messages=[
                    {
                        "role": "system",
                        "content": f"Rewrite the given {source_platform} post for "
                        f"{target}: {constraint}. Preserve the core message and intent."
                        + LANGUAGE_RULE,
                    },
                    {"role": "user", "content": content},
                ],
                temperature=0.7,
            )
            text = (response.choices[0].message.content or "").strip()
            if not text:
                return None
            repurposed_map[target] = text
        return repurposed_map

    repurposed, meta = execute_with_failover(
        _invoke,
        model_provider=model_provider,
        fallback_providers=fallback_providers,
        selection_mode=selection_mode,
    )

    if repurposed:
        return {
            "sourcePlatform": source_platform,
            "repurposed": repurposed,
            "provider": meta["provider"],
            "label": meta["label"],
            "model": meta["model"],
            "requestedProvider": meta["requestedProvider"],
            "selectionMode": meta["selectionMode"],
            "fallbackUsed": meta["fallbackUsed"],
            "fallbackNotice": meta["fallbackNotice"],
            "attemptedProviders": meta["attemptedProviders"],
        }

    results = {}
    for target in target_platforms:
        if target == "twitter":
            trimmed = content[:260] + ("..." if len(content) > 260 else "")
            results[target] = f"{trimmed}\n\n#Tech #Insights"
        elif target == "linkedin":
            results[target] = (
                f"Key Insight:\n\n{content}\n\nWhy this matters for modern teams: continuous "
                "improvement drives long-term compound growth.\n\n#Leadership #BusinessStrategy"
            )
        elif target == "instagram":
            results[target] = (
                f"✨ {content}\n\nSave this for later! 📌\n\n#Creators #MarketingTips #Inspiration"
            )
        elif target == "facebook":
            results[target] = f"{content}\n\nWhat are your thoughts on this? Share below!"
        elif target in ("gbp", "google_business"):
            results[target] = f"📍 {content}\n\nVisit or contact us today to learn more!"
        else:
            results[target] = content

    return {
        "sourcePlatform": source_platform,
        "repurposed": results,
        "provider": "template",
        "label": "Template Fallback",
        "model": "local-ai-engine",
        "requestedProvider": meta["requestedProvider"],
        "selectionMode": meta["selectionMode"],
        "fallbackUsed": True,
        "fallbackNotice": meta["fallbackNotice"],
        "attemptedProviders": meta["attemptedProviders"],
    }


PLATFORM_LIMITS = {
    "twitter": 280,
    "instagram": 2200,
    "linkedin": 3000,
    "facebook": 5000,
    "gbp": 1500,
}


def _clamp_to_platform_limit(text: str, channel: str) -> str:
    limit = PLATFORM_LIMITS.get(channel, 5000)
    if len(text) <= limit:
        return text
    truncated = text[: limit - 3]
    last_space = truncated.rfind(" ")
    if last_space > 0 and (len(truncated) - last_space) < 25:
        truncated = truncated[:last_space]
    return truncated.rstrip() + "..."


def _build_fallback_variant(ch: str, idea: str, tone: str) -> str:
    cleaned = idea.strip()
    if ch == "twitter":
        prefix = "💡 " if tone == "professional" else "✨ "
        body = f"{prefix}{cleaned}"
        return _clamp_to_platform_limit(body, "twitter")
    elif ch == "linkedin":
        if tone in ("casual", "playful"):
            callout = "What has your experience been with this? Let's connect below."
        else:
            callout = "What has your perspective or strategy been on this? Let's discuss."
        return f"{cleaned}\n\n{callout}"
    elif ch == "instagram":
        return f"{cleaned}\n\nSave this for later and share your thoughts below! 📌"
    elif ch == "facebook":
        return f"{cleaned}\n\nWhat are your thoughts on this? Join the conversation below! 👇"
    elif ch == "gbp":
        return f"{cleaned}\n\nLearn more or visit us today!"
    return cleaned


def _generate_single_channel_variant_strict(
    ch: str,
    idea: str,
    tone: str,
    profile_context: str,
    source_post: dict | None,
    client,
    model_name: str,
    provider_name: str,
    perf_block: str = "",
) -> dict:
    constraint = PLATFORM_CONSTRAINTS.get(ch, "concise and platform-native")
    title = f"{ch.capitalize()} Post: {idea[:30]}"
    system_prompt = (
        f"You are an expert social media copywriter. Write a platform-native post "
        f"for {ch} based on the given idea. Requirements: {constraint}. "
        f"Tone: {tone}.{profile_context}{perf_block} Return ONLY the post body text without "
        f"any meta commentary or markdown quotes." + LANGUAGE_RULE
    )
    user_prompt = f"Idea to adapt:\n{idea}"
    if source_post and source_post.get("body"):
        user_prompt += f"\n\nSource post reference:\n{source_post['body']}"

    res = client.chat.completions.create(
        model=model_name,
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        temperature=0.7,
    )
    raw_body = (res.choices[0].message.content or "").strip()
    if not raw_body:
        raise RuntimeError(f"Empty variant response for channel '{ch}'")

    body = _clamp_to_platform_limit(raw_body, ch)
    tags = re.findall(r"#\w+", body)
    return {
        "channel": ch,
        "content": {
            "title": title,
            "body": body,
            "hashtags": tags if tags else [],
            "mediaUrls": [],
        },
        "tone": tone,
        "provider": provider_name,
        "model": model_name,
    }


def generate_variants(
    idea: str,
    channels: list | None = None,
    tone: str = "casual",
    business_profile: dict | None = None,
    source_post: dict | None = None,
    performance_context: dict | None = None,
    model_provider: str | None = None,
    selection_mode: str | None = None,
    fallback_providers: list[str] | None = None,
) -> dict:
    allowed = ["twitter", "linkedin", "instagram", "facebook", "gbp"]
    if channels is not None:
        seen = set()
        clean_channels = []
        for ch in channels:
            if isinstance(ch, str):
                c = ch.lower().strip()
                if c == "google_business":
                    c = "gbp"
                if c in allowed and c not in seen:
                    seen.add(c)
                    clean_channels.append(c)
        if not clean_channels:
            raise ValueError("None of the requested channels are supported")
        channels = clean_channels
    else:
        channels = ["instagram", "facebook"]

    idea = idea.strip()[:5000]
    profile_context = _format_profile_context(business_profile)

    def _invoke(client, model_name, provider_name, _label):
        variants_by_channel = {}
        with ThreadPoolExecutor(max_workers=min(len(channels), 4)) as executor:
            futures = {
                executor.submit(
                    _generate_single_channel_variant_strict,
                    ch,
                    idea,
                    tone,
                    profile_context,
                    source_post,
                    client,
                    model_name,
                    provider_name,
                    _format_performance_context(performance_context, ch),
                ): ch
                for ch in channels
            }
            for future in as_completed(futures):
                ch = futures[future]
                variants_by_channel[ch] = future.result()
        return [variants_by_channel[ch] for ch in channels]

    ordered_variants, meta = execute_with_failover(
        _invoke,
        model_provider=model_provider,
        fallback_providers=fallback_providers,
        selection_mode=selection_mode,
    )

    if ordered_variants:
        return {
            "idea": idea,
            "tone": tone,
            "variants": ordered_variants,
            "provider": meta["provider"],
            "label": meta["label"],
            "model": meta["model"],
            "requestedProvider": meta["requestedProvider"],
            "selectionMode": meta["selectionMode"],
            "fallbackUsed": meta["fallbackUsed"],
            "fallbackNotice": meta["fallbackNotice"],
            "attemptedProviders": meta["attemptedProviders"],
        }

    fallback_variants = []
    for ch in channels:
        fallback_body = _build_fallback_variant(ch, idea, tone)
        fallback_variants.append(
            {
                "channel": ch,
                "content": {
                    "title": f"{ch.capitalize()} Post: {idea[:30]}",
                    "body": fallback_body,
                    "hashtags": re.findall(r"#\w+", fallback_body),
                    "mediaUrls": [],
                },
                "tone": tone,
                "provider": "template",
                "model": "template-fallback",
            }
        )

    return {
        "idea": idea,
        "tone": tone,
        "variants": fallback_variants,
        "provider": "template",
        "label": "Template Fallback",
        "model": "template-fallback",
        "requestedProvider": meta["requestedProvider"],
        "selectionMode": meta["selectionMode"],
        "fallbackUsed": True,
        "fallbackNotice": meta["fallbackNotice"],
        "attemptedProviders": meta["attemptedProviders"],
    }


CAMPAIGN_ARC_PHASES = [
    ("Announcement & Hook", "Introduce the core promise clearly and spark curiosity."),
    ("Value & Benefits", "Highlight what makes this valuable for the target audience."),
    ("Behind the Scenes / Proof", "Build trust with a relatable story, detail, or customer win."),
    ("Direct Offer & CTA", "Make a clear, low-friction invitation to take action."),
    ("FAQ & Community", "Answer a common question and invite replies or questions."),
    ("Final Reminder", "Create friendly momentum before the campaign window closes."),
]

DEFAULT_POST_TIMES = ["09:30", "12:30", "17:30"]


def _normalize_campaign_channel(raw: str) -> str | None:
    if not isinstance(raw, str):
        return None
    c = raw.lower().strip()
    if c == "google_business":
        c = "gbp"
    if c in ("twitter", "linkedin", "instagram", "facebook", "gbp"):
        return c
    return None


def _extract_json_object(raw_text: str) -> dict | None:
    if not raw_text or not isinstance(raw_text, str):
        return None
    text = raw_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except Exception:
        pass
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        try:
            parsed = json.loads(text[start:end + 1])
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            return None
    return None


def _build_fallback_campaign_plan(
    goal: str,
    channels: list[str],
    span_days: int,
    total_posts: int,
    tone: str,
    business_profile: dict | None = None,
    name: str | None = None,
    meta: dict | None = None,
) -> dict:
    bp = business_profile or {}
    offer = (bp.get("offer") or "").strip()
    audience = (bp.get("audience") or "").strip()
    campaign_name = (name or "").strip() or f"Campaign: {goal[:48]}"

    pillars = [phase[0] for phase in CAMPAIGN_ARC_PHASES[: min(4, max(2, total_posts))]]
    strategy_parts = [f"A {total_posts}-post multi-channel campaign focused on: {goal}."]
    if audience:
        strategy_parts.append(f"Tailored for {audience}.")
    if offer:
        strategy_parts.append(f"Anchored around {offer}.")
    strategy_parts.append(
        f"Sequenced across {', '.join(channels)} to build awareness, trust, and action."
    )

    posts = []
    for idx in range(total_posts):
        phase_name, phase_angle = CAMPAIGN_ARC_PHASES[idx % len(CAMPAIGN_ARC_PHASES)]
        ch = channels[idx % len(channels)]
        if total_posts == 1 or span_days == 0:
            day_offset = 0
        else:
            day_offset = round(idx * span_days / (total_posts - 1))
        suggested_time = DEFAULT_POST_TIMES[idx % len(DEFAULT_POST_TIMES)]
        body = _build_fallback_variant(ch, f"{goal} — {phase_angle}", tone)
        tags = re.findall(r"#\w+", body)
        posts.append(
            {
                "dayOffset": day_offset,
                "suggestedTime": suggested_time,
                "channel": ch,
                "pillar": phase_name,
                "title": f"{phase_name} ({ch.upper()})",
                "body": _clamp_to_platform_limit(body, ch),
                "hashtags": tags,
                "callToAction": "Learn more or reach out today",
            }
        )

    meta = meta or {}
    return {
        "name": campaign_name,
        "goal": goal,
        "tone": tone,
        "strategySummary": " ".join(strategy_parts),
        "contentPillars": pillars,
        "posts": posts,
        "provider": "template",
        "label": "Template Fallback",
        "model": "template-fallback",
        "requestedProvider": meta.get("requestedProvider"),
        "selectionMode": meta.get("selectionMode", "round_robin"),
        "fallbackUsed": True,
        "fallbackNotice": meta.get("fallbackNotice"),
        "attemptedProviders": meta.get("attemptedProviders", []),
    }


def generate_campaign_plan(
    goal: str,
    channels: list | None = None,
    start_date: str | None = None,
    end_date: str | None = None,
    total_posts: int = 5,
    tone: str = "professional",
    business_profile: dict | None = None,
    name: str | None = None,
    notes: str | None = None,
    slots: list | None = None,
    performance_context: dict | None = None,
    model_provider: str | None = None,
    selection_mode: str | None = None,
    fallback_providers: list[str] | None = None,
) -> dict:
    clean_goal = (goal or "").strip()[:2000]
    if not clean_goal:
        raise ValueError("`goal` is required")

    clean_channels = []
    if isinstance(channels, list) and len(channels) > 0:
        seen = set()
        for ch in channels:
            norm = _normalize_campaign_channel(ch)
            if norm and norm not in seen:
                seen.add(norm)
                clean_channels.append(norm)
    if not clean_channels:
        clean_channels = ["instagram", "facebook"]

    has_slots = isinstance(slots, list) and len(slots) > 0
    max_cap = 60 if has_slots else 30
    try:
        num_posts = max(1, min(int(total_posts), max_cap))
    except Exception:
        num_posts = 5

    # Compute campaign span in days
    span_days = 6
    if start_date and end_date:
        try:
            s_dt = datetime.fromisoformat(str(start_date).replace("Z", "+00:00"))
            e_dt = datetime.fromisoformat(str(end_date).replace("Z", "+00:00"))
            diff = (e_dt.date() - s_dt.date()).days
            span_days = max(0, min(diff, 90))
        except Exception:
            span_days = 6

    bp = business_profile or {}
    profile_lines = []
    if bp.get("businessType"):
        profile_lines.append(f"Business type: {bp['businessType']}")
    if bp.get("offer"):
        profile_lines.append(f"Core offer: {bp['offer']}")
    if bp.get("audience"):
        profile_lines.append(f"Target audience: {bp['audience']}")
    loc = bp.get("location") or {}
    if isinstance(loc, dict):
        loc_str = ", ".join(
            p for p in [loc.get("city"), loc.get("region"), loc.get("country")] if p
        )
        if loc_str:
            profile_lines.append(f"Location: {loc_str}")
    profile_block = (
        "\nBusiness context:\n- " + "\n- ".join(profile_lines) if profile_lines else ""
    )
    notes_block = f"\nAdditional notes: {notes.strip()[:500]}" if notes else ""
    perf_block = _format_performance_context(performance_context)
    channel_rules = "\n".join(
        f"- {ch}: {PLATFORM_CONSTRAINTS.get(ch, 'concise and platform-native')}"
        for ch in clean_channels
    )

    system_prompt = (
        "You are an expert social media strategist for small businesses. "
        "Turn a business goal into a cohesive, multi-post, multi-channel "
        "campaign calendar. "
        "Respond with ONLY valid JSON matching this exact schema:\n"
        "{\n"
        '  "name": "Short memorable campaign title",\n'
        '  "strategySummary": "2-3 sentence campaign arc and rationale",\n'
        '  "contentPillars": ["Pillar 1", "Pillar 2", "Pillar 3"],\n'
        '  "posts": [\n'
        "    {\n"
        '      "dayOffset": 0,\n'
        '      "suggestedTime": "09:30",\n'
        '      "channel": "instagram",\n'
        '      "pillar": "Announcement & Hook",\n'
        '      "title": "Short post title",\n'
        '      "body": "Platform-native post copy ready to publish",\n'
        '      "hashtags": ["#Tag1", "#Tag2"],\n'
        '      "callToAction": "Clear next step"\n'
        "    }\n"
        "  ]\n"
        "}\n"
        "No markdown fences, no commentary outside the JSON."
        + LANGUAGE_RULE
        + " This applies to every text value in the JSON."
    )
    slot_block = ""
    if has_slots:
        slot_lines = []
        for s in slots[:num_posts]:
            if not isinstance(s, dict):
                continue
            s_idx = s.get("slotIndex", len(slot_lines))
            s_cat = s.get("category", "")
            s_ch = s.get("channel", "instagram")
            s_date = str(s.get("scheduledAt") or "")[:10]
            s_title = str(s.get("title") or "")[:80]
            s_brief = str(s.get("brief") or "")[:200]
            slot_lines.append(
                f"- Slot {s_idx}: category={s_cat}, channel={s_ch}, "
                f'date={s_date}, title="{s_title}", brief="{s_brief}"'
            )
        if slot_lines:
            slot_block = (
                "\n\nPre-assigned content slots (write ONE post for each slot, "
                "matching its category, channel, and brief; "
                "include slotIndex and category on each post):\n"
                + "\n".join(slot_lines)
            )

    user_prompt = (
        f"Campaign goal: {clean_goal}\n"
        f"Desired campaign name: {name or '(suggest a clear name)'}\n"
        f"Channels to rotate across: {', '.join(clean_channels)}\n"
        f"Total posts to plan: {num_posts}\n"
        f"Campaign window: dayOffset 0 through {span_days} "
        "(spread posts across the window)\n"
        f"Tone: {tone}"
        f"{profile_block}"
        f"{notes_block}"
        f"{perf_block}"
        f"{slot_block}\n\n"
        f"Channel guidelines:\n{channel_rules}"
    )

    def _invoke(client, model_name, _provider_name, _label):
        res = client.chat.completions.create(
            model=model_name,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            temperature=0.7,
        )
        raw_content = res.choices[0].message.content or ""
        parsed = _extract_json_object(raw_content)

        if not parsed or not isinstance(parsed.get("posts"), list) or len(parsed["posts"]) == 0:
            return None

        normalized_posts = []
        for idx, item in enumerate(parsed["posts"][:num_posts]):
            if not isinstance(item, dict):
                continue
            raw_body = str(item.get("body") or "").strip()
            if not raw_body:
                continue
            ch = _normalize_campaign_channel(item.get("channel"))
            if not ch or ch not in clean_channels:
                ch = clean_channels[idx % len(clean_channels)]

            try:
                day_offset = int(item.get("dayOffset", 0))
            except Exception:
                day_offset = (
                    round(idx * span_days / max(1, num_posts - 1)) if num_posts > 1 else 0
                )
            day_offset = max(0, min(day_offset, span_days))

            default_time = DEFAULT_POST_TIMES[idx % len(DEFAULT_POST_TIMES)]
            suggested_time = str(item.get("suggestedTime") or default_time).strip()
            if not re.match(r"^\d{2}:\d{2}$", suggested_time):
                suggested_time = default_time

            body = _clamp_to_platform_limit(raw_body, ch)
            raw_tags = item.get("hashtags")
            if isinstance(raw_tags, list):
                hashtags = [
                    t if str(t).startswith("#") else f"#{str(t).lstrip('#')}"
                    for t in raw_tags
                    if str(t).strip()
                ][:10]
            else:
                hashtags = re.findall(r"#\w+", body)

            slot_ref = None
            if has_slots:
                req_slot = item.get("slotIndex")
                if (
                    isinstance(req_slot, int)
                    and 0 <= req_slot < len(slots)
                    and isinstance(slots[req_slot], dict)
                ):
                    slot_ref = slots[req_slot]
                elif idx < len(slots) and isinstance(slots[idx], dict):
                    slot_ref = slots[idx]

            default_pillar = (
                str(slot_ref.get("pillar") or "")
                if slot_ref
                else CAMPAIGN_ARC_PHASES[idx % len(CAMPAIGN_ARC_PHASES)][0]
            )
            pillar = str(item.get("pillar") or default_pillar).strip()[:80]
            slot_title = slot_ref.get("title") if slot_ref else ""
            title = str(
                item.get("title") or slot_title or f"{pillar} ({ch.upper()})"
            ).strip()[:160]
            cta = str(item.get("callToAction") or "").strip()[:160]

            post_entry = {
                "dayOffset": slot_ref.get("dayOffset", day_offset) if slot_ref else day_offset,
                "suggestedTime": (
                    slot_ref.get("suggestedTime", suggested_time) if slot_ref else suggested_time
                ),
                "channel": ch,
                "pillar": pillar,
                "title": title,
                "body": body,
                "hashtags": hashtags,
                "callToAction": cta,
            }
            if slot_ref is not None:
                post_entry["slotIndex"] = slot_ref.get("slotIndex", idx)
                post_entry["category"] = item.get("category") or slot_ref.get("category")
            elif item.get("category"):
                post_entry["category"] = item.get("category")

            normalized_posts.append(post_entry)

        if not normalized_posts:
            return None

        raw_pillars = parsed.get("contentPillars")
        pillars = (
            [str(p).strip() for p in raw_pillars if str(p).strip()][:6]
            if isinstance(raw_pillars, list)
            else list(dict.fromkeys(p["pillar"] for p in normalized_posts))[:4]
        )
        resolved_name = name or parsed.get("name") or f"Campaign: {clean_goal[:48]}"
        return {
            "name": str(resolved_name).strip()[:120],
            "strategySummary": str(
                parsed.get("strategySummary")
                or f"Multi-channel campaign designed to achieve: {clean_goal}."
            ).strip()[:1000],
            "contentPillars": pillars,
            "posts": normalized_posts,
        }

    plan_result, meta = execute_with_failover(
        _invoke,
        model_provider=model_provider,
        fallback_providers=fallback_providers,
        selection_mode=selection_mode,
    )

    if plan_result:
        return {
            "name": plan_result["name"],
            "goal": clean_goal,
            "tone": tone,
            "strategySummary": plan_result["strategySummary"],
            "contentPillars": plan_result["contentPillars"],
            "posts": plan_result["posts"],
            "provider": meta["provider"],
            "label": meta["label"],
            "model": meta["model"],
            "requestedProvider": meta["requestedProvider"],
            "selectionMode": meta["selectionMode"],
            "fallbackUsed": meta["fallbackUsed"],
            "fallbackNotice": meta["fallbackNotice"],
            "attemptedProviders": meta["attemptedProviders"],
        }

    return _build_fallback_campaign_plan(
        goal=clean_goal,
        channels=clean_channels,
        span_days=span_days,
        total_posts=num_posts,
        tone=tone,
        business_profile=business_profile,
        name=name,
        meta=meta,
    )
