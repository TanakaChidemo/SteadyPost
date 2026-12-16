import json
import os
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from dotenv import load_dotenv
from openai import OpenAI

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


def _is_configured(key: str | None) -> bool:
    """Validate whether an API key has been set with a real value."""
    if not key:
        return False
    k = key.strip()
    return bool(k and not k.startswith("your_") and k != "placeholder")


def _get_active_model_and_client():
    """Return the first configured (client, model_name, provider_name) tuple for secondary tasks."""
    groq_key = os.getenv("GROQ_API_KEY")
    if _is_configured(groq_key):
        try:
            model = os.getenv("GROQ_MODEL", "openai/gpt-oss-20b")
            client = OpenAI(
                api_key=groq_key,
                base_url="https://api.groq.com/openai/v1",
                timeout=12.0,
            )
            return client, model, "groq"
        except Exception:
            pass

    openrouter_key = os.getenv("OPENROUTER_API_KEY")
    if _is_configured(openrouter_key):
        try:
            model = os.getenv("OPENROUTER_MODEL", "openrouter/auto")
            return (
                OpenAI(
                    api_key=openrouter_key,
                    base_url="https://openrouter.ai/api/v1",
                    default_headers={
                        "HTTP-Referer": "http://localhost:3000",
                        "X-Title": "SteadyPost",
                    },
                    timeout=12.0,
                ),
                model,
                "openrouter",
            )
        except Exception:
            pass

    gemini_key = os.getenv("GEMINI_API_KEY")
    if _is_configured(gemini_key):
        try:
            model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash")
            return (
                OpenAI(
                    api_key=gemini_key,
                    base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
                    timeout=12.0,
                ),
                model,
                "gemini",
            )
        except Exception:
            pass

    openai_key = os.getenv("OPENAI_API_KEY")
    if _is_configured(openai_key):
        try:
            return OpenAI(api_key=openai_key, timeout=12.0), "gpt-4o-mini", "openai"
        except Exception:
            pass

    return None, None, None


def _generate_with_groq(messages: list) -> dict:
    key = os.getenv("GROQ_API_KEY")
    model = os.getenv("GROQ_MODEL", "openai/gpt-oss-20b")
    if not _is_configured(key):
        return {
            "provider": "groq",
            "label": "Groq",
            "model": model,
            "caption": None,
            "status": "not_configured",
            "error": "GROQ_API_KEY is not configured in ai-service/.env",
        }
    try:
        client = OpenAI(api_key=key, base_url="https://api.groq.com/openai/v1", timeout=12.0)
        res = client.chat.completions.create(model=model, messages=messages, temperature=0.8)
        caption = res.choices[0].message.content.strip()
        return {
            "provider": "groq",
            "label": "Groq",
            "model": model,
            "caption": caption,
            "status": "success",
            "error": None,
        }
    except Exception as e:
        return {
            "provider": "groq",
            "label": "Groq",
            "model": model,
            "caption": None,
            "status": "error",
            "error": str(e),
        }


def _generate_with_openrouter(messages: list) -> dict:
    key = os.getenv("OPENROUTER_API_KEY")
    model = os.getenv("OPENROUTER_MODEL", "openrouter/auto")
    if not _is_configured(key):
        return {
            "provider": "openrouter",
            "label": "OpenRouter",
            "model": model,
            "caption": None,
            "status": "not_configured",
            "error": "OPENROUTER_API_KEY is not configured in ai-service/.env",
        }
    try:
        client = OpenAI(
            api_key=key,
            base_url="https://openrouter.ai/api/v1",
            default_headers={"HTTP-Referer": "http://localhost:3000", "X-Title": "SteadyPost"},
            timeout=14.0,
        )
        res = client.chat.completions.create(model=model, messages=messages, temperature=0.8)
        caption = res.choices[0].message.content.strip()
        return {
            "provider": "openrouter",
            "label": "OpenRouter",
            "model": model,
            "caption": caption,
            "status": "success",
            "error": None,
        }
    except Exception as e:
        return {
            "provider": "openrouter",
            "label": "OpenRouter",
            "model": model,
            "caption": None,
            "status": "error",
            "error": str(e),
        }


def _generate_with_gemini(messages: list) -> dict:
    key = os.getenv("GEMINI_API_KEY")
    model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash")
    if not _is_configured(key):
        return {
            "provider": "gemini",
            "label": "Google Gemini",
            "model": model,
            "caption": None,
            "status": "not_configured",
            "error": "GEMINI_API_KEY is not configured in ai-service/.env",
        }
    try:
        client = OpenAI(
            api_key=key,
            base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
            timeout=12.0,
        )
        res = client.chat.completions.create(model=model, messages=messages, temperature=0.8)
        caption = res.choices[0].message.content.strip()
        return {
            "provider": "gemini",
            "label": "Google Gemini",
            "model": model,
            "caption": caption,
            "status": "success",
            "error": None,
        }
    except Exception as e:
        return {
            "provider": "gemini",
            "label": "Google Gemini",
            "model": model,
            "caption": None,
            "status": "error",
            "error": str(e),
        }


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
    else:  # Instagram
        return (
            f"✨ Exploring {topic}\n\nTransforming ideas into high-impact results takes the "
            "right strategy and focus. Double tap if you agree! 💫\n\n#GrowthMindset "
            "#CreatorCommunity #Innovation #Strategy"
        )


def generate_caption(topic: str, platform: str = "instagram", tone: str = "casual") -> dict:
    constraint = PLATFORM_CONSTRAINTS.get(platform, "general social media best practices")
    messages = [
        {
            "role": "system",
            "content": (
                f"You are a social media copywriter. Write for {platform}: "
                f"{constraint}. Tone: {tone}." + LANGUAGE_RULE
            ),
        },
        {"role": "user", "content": f"Write a caption about: {topic}"},
    ]

    providers = [
        ("groq", _generate_with_groq),
        ("openrouter", _generate_with_openrouter),
        ("gemini", _generate_with_gemini),
    ]

    candidates_by_name = {}
    with ThreadPoolExecutor(max_workers=3) as executor:
        future_to_name = {executor.submit(fn, messages): name for name, fn in providers}
        for future in as_completed(future_to_name):
            name = future_to_name[future]
            try:
                candidates_by_name[name] = future.result()
            except Exception as err:
                candidates_by_name[name] = {
                    "provider": name,
                    "label": name.capitalize(),
                    "model": "unknown",
                    "caption": None,
                    "status": "error",
                    "error": str(err),
                }

    # Ensure consistent order: Groq, OpenRouter, Gemini
    candidates = [candidates_by_name[name] for name, _ in providers if name in candidates_by_name]

    # Select the first successfully generated caption for backward compatibility
    successful_candidate = next(
        (c for c in candidates if c.get("status") == "success" and c.get("caption")),
        None,
    )

    if successful_candidate:
        primary_caption = successful_candidate["caption"]
        primary_model = successful_candidate["model"]
    else:
        primary_caption = _local_template_caption(topic, platform, tone)
        primary_model = "local-template-fallback"

    return {
        "platform": platform,
        "tone": tone,
        "caption": primary_caption,
        "model": primary_model,
        "candidates": candidates,
    }


def generate_hashtags(content: str, platform: str = "instagram", max_tags: int = 10) -> dict:
    client, model_name, _provider = _get_active_model_and_client()

    if client:
        try:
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
            raw = response.choices[0].message.content.strip()
            hashtags = re.findall(r"#\w+", raw)[:max_tags]
            if hashtags:
                return {"platform": platform, "hashtags": hashtags, "model": model_name}
        except Exception:
            pass

    # Clean words and build tags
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

    return {"platform": platform, "hashtags": unique_tags, "model": "local-ai-engine"}


def repurpose_content(content: str, source_platform: str, target_platforms: list) -> dict:
    client, model_name, _provider = _get_active_model_and_client()
    results = {}

    if client:
        try:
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
                results[target] = response.choices[0].message.content.strip()

            return {"sourcePlatform": source_platform, "repurposed": results, "model": model_name}
        except Exception:
            pass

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
        else:
            results[target] = content

    return {"sourcePlatform": source_platform, "repurposed": results, "model": "local-ai-engine"}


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


def _generate_single_channel_variant(
    ch: str,
    idea: str,
    tone: str,
    profile_context: str,
    source_post: dict | None,
    client,
    model_name: str,
    provider_name: str | None = None,
) -> dict:
    constraint = PLATFORM_CONSTRAINTS.get(ch, "concise and platform-native")
    title = f"{ch.capitalize()} Post: {idea[:30]}"
    body = None
    is_ai = False

    if client:
        try:
            system_prompt = (
                f"You are an expert social media copywriter. Write a platform-native post "
                f"for {ch} based on the given idea. Requirements: {constraint}. "
                f"Tone: {tone}.{profile_context} Return ONLY the post body text without "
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
            raw_body = res.choices[0].message.content.strip()
            if raw_body:
                body = _clamp_to_platform_limit(raw_body, ch)
                is_ai = True
        except Exception:
            body = None
            is_ai = False

    if not body:
        body = _build_fallback_variant(ch, idea, tone)
        is_ai = False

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
        "provider": (provider_name or "ai") if is_ai else "template",
        "model": model_name if is_ai else "template-fallback",
    }


def generate_variants(
    idea: str,
    channels: list | None = None,
    tone: str = "casual",
    business_profile: dict | None = None,
    source_post: dict | None = None,
) -> dict:
    allowed = ["twitter", "linkedin", "instagram", "facebook", "gbp"]
    if channels is not None:
        seen = set()
        clean_channels = []
        for ch in channels:
            if isinstance(ch, str):
                c = ch.lower().strip()
                if c in allowed and c not in seen:
                    seen.add(c)
                    clean_channels.append(c)
        if not clean_channels:
            raise ValueError("None of the requested channels are supported")
        channels = clean_channels
    else:
        channels = ["instagram", "facebook"]

    idea = idea.strip()[:5000]
    client, model_name, provider_name = _get_active_model_and_client()

    profile_context = ""
    if business_profile:
        b_type = business_profile.get("businessType", "")
        b_aud = business_profile.get("audience", "")
        b_off = business_profile.get("offer", "")
        profile_context = (
            f" Context: Business={b_type}, Audience={b_aud}, Offer={b_off}."
        )

    variants_by_channel = {}
    with ThreadPoolExecutor(max_workers=min(len(channels), 4)) as executor:
        futures = {
            executor.submit(
                _generate_single_channel_variant,
                ch,
                idea,
                tone,
                profile_context,
                source_post,
                client,
                model_name,
                provider_name,
            ): ch
            for ch in channels
        }
        for future in as_completed(futures):
            ch = futures[future]
            try:
                res = future.result()
                variants_by_channel[ch] = res
            except Exception:
                fallback_body = _build_fallback_variant(ch, idea, tone)
                variants_by_channel[ch] = {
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

    ordered_variants = [
        variants_by_channel[ch] for ch in channels if ch in variants_by_channel
    ]
    any_ai = any(v.get("provider") not in ("template", None) for v in ordered_variants)
    return {
        "idea": idea,
        "tone": tone,
        "variants": ordered_variants,
        "provider": (provider_name or "ai") if any_ai else "template",
        "model": model_name if any_ai else "template-fallback",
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
        idea = f"{phase_name}: {goal}"
        if offer:
            idea += f" ({offer})"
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

    return {
        "name": campaign_name,
        "goal": goal,
        "tone": tone,
        "strategySummary": " ".join(strategy_parts),
        "contentPillars": pillars,
        "posts": posts,
        "provider": "template",
        "model": "template-fallback",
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

    try:
        num_posts = max(1, min(int(total_posts), 30))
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

    client, model_name, provider_name = _get_active_model_and_client()
    if client:
        try:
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
                "\nBusiness context:\n- " + "\n- ".join(profile_lines)
                if profile_lines
                else ""
            )
            notes_block = f"\nAdditional notes: {notes.strip()[:500]}" if notes else ""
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
            user_prompt = (
                f"Campaign goal: {clean_goal}\n"
                f"Desired campaign name: {name or '(suggest a clear name)'}\n"
                f"Channels to rotate across: {', '.join(clean_channels)}\n"
                f"Total posts to plan: {num_posts}\n"
                f"Campaign window: dayOffset 0 through {span_days} "
                "(spread posts across the window)\n"
                f"Tone: {tone}"
                f"{profile_block}"
                f"{notes_block}\n\n"
                f"Channel guidelines:\n{channel_rules}"
            )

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

            if parsed and isinstance(parsed.get("posts"), list) and len(parsed["posts"]) > 0:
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
                            round(idx * span_days / max(1, num_posts - 1))
                            if num_posts > 1
                            else 0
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

                    default_pillar = CAMPAIGN_ARC_PHASES[idx % len(CAMPAIGN_ARC_PHASES)][0]
                    pillar = str(item.get("pillar") or default_pillar).strip()[:80]
                    title = str(item.get("title") or f"{pillar} ({ch.upper()})").strip()[:160]
                    cta = str(item.get("callToAction") or "").strip()[:160]

                    normalized_posts.append(
                        {
                            "dayOffset": day_offset,
                            "suggestedTime": suggested_time,
                            "channel": ch,
                            "pillar": pillar,
                            "title": title,
                            "body": body,
                            "hashtags": hashtags,
                            "callToAction": cta,
                        }
                    )

                if normalized_posts:
                    raw_pillars = parsed.get("contentPillars")
                    pillars = (
                        [str(p).strip() for p in raw_pillars if str(p).strip()][:6]
                        if isinstance(raw_pillars, list)
                        else list(dict.fromkeys(p["pillar"] for p in normalized_posts))[:4]
                    )
                    resolved_name = name or parsed.get("name") or f"Campaign: {clean_goal[:48]}"
                    return {
                        "name": str(resolved_name).strip()[:120],
                        "goal": clean_goal,
                        "tone": tone,
                        "strategySummary": str(
                            parsed.get("strategySummary")
                            or f"Multi-channel campaign designed to achieve: {clean_goal}."
                        ).strip()[:1000],
                        "contentPillars": pillars,
                        "posts": normalized_posts,
                        "provider": provider_name or "ai",
                        "model": model_name or "ai",
                    }
        except Exception:
            pass

    return _build_fallback_campaign_plan(
        goal=clean_goal,
        channels=clean_channels,
        span_days=span_days,
        total_posts=num_posts,
        tone=tone,
        business_profile=business_profile,
        name=name,
    )
