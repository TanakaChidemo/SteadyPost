from types import SimpleNamespace
import pytest

from app.services import llm_providers
from app.services.content_generator import (
    _clamp_to_platform_limit,
    _build_fallback_variant,
    generate_caption,
    generate_campaign_plan,
    generate_hashtags,
    generate_variants,
    repurpose_content,
)


def _make_fake_client(
    reply_text: str | None = None,
    error: Exception | None = None,
    calls: list | None = None,
    pid: str = "",
):
    def _create(**kwargs):
        if calls is not None:
            calls.append((pid, kwargs.get("model")))
        if error is not None:
            raise error
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=reply_text or ""))]
        )

    return SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=_create)))


def test_clamp_to_platform_limit_twitter():
    long_text = "A" * 350
    clamped = _clamp_to_platform_limit(long_text, "twitter")
    assert len(clamped) <= 280
    assert clamped.endswith("...")


def test_build_fallback_variant_content():
    idea = "Fresh sourdough every morning, baked in Harare"

    tw = _build_fallback_variant("twitter", idea, "casual")
    assert "Fresh sourdough" in tw
    assert len(tw) <= 280

    li = _build_fallback_variant("linkedin", idea, "professional")
    assert "Fresh sourdough" in li
    assert "2026" not in li
    assert "modern execution" not in li

    ig = _build_fallback_variant("instagram", idea, "casual")
    assert "Fresh sourdough" in ig
    assert "#CreatorEconomy" not in ig
    assert "#Every" not in ig

    fb = _build_fallback_variant("facebook", idea, "casual")
    assert "Fresh sourdough" in fb


def test_generate_variants_fallback_labels(monkeypatch):
    for key in ("GROQ_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY", "OPENAI_API_KEY"):
        monkeypatch.delenv(key, raising=False)
    llm_providers.reset_round_robin()

    idea = "Fresh sourdough every morning"
    result = generate_variants(
        idea=idea,
        channels=["instagram", "facebook"],
        tone="casual",
    )
    assert result["idea"] == idea
    assert len(result["variants"]) == 2
    assert result["provider"] == "template"
    assert result["fallbackUsed"] is True
    for v in result["variants"]:
        assert v["provider"] == "template"
        assert v["model"] == "template-fallback"
        assert v["channel"] in ("instagram", "facebook")


def test_generate_variants_channel_filtering_and_deduplication(monkeypatch):
    for key in ("GROQ_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY", "OPENAI_API_KEY"):
        monkeypatch.delenv(key, raising=False)
    idea = "Community garden project"
    result = generate_variants(
        idea=idea,
        channels=["facebook", "facebook", "tiktok", "myspace", "instagram"],
    )
    channels_returned = [v["channel"] for v in result["variants"]]
    assert channels_returned == ["facebook", "instagram"]


def test_generate_variants_unknown_channels_only():
    with pytest.raises(ValueError, match="None of the requested channels are supported"):
        generate_variants(idea="Test idea", channels=["tiktok", "myspace"])


def test_generate_variants_default_channels(monkeypatch):
    for key in ("GROQ_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY", "OPENAI_API_KEY"):
        monkeypatch.delenv(key, raising=False)
    result = generate_variants(idea="Default channel test", channels=None)
    channels_returned = [v["channel"] for v in result["variants"]]
    assert channels_returned == ["instagram", "facebook"]


def test_generate_caption_uses_single_model_round_robin(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "sk-groq-test")
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-or-test")
    monkeypatch.setenv("GEMINI_API_KEY", "sk-gemini-test")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    llm_providers.reset_round_robin()

    calls = []

    def fake_create_client(pid, timeout=None):
        return (
            _make_fake_client(reply_text=f"Caption from {pid}", calls=calls, pid=pid),
            f"{pid}-model",
            llm_providers.get_provider_label(pid),
        )

    monkeypatch.setattr(llm_providers, "create_client", fake_create_client)

    r1 = generate_caption(topic="Spring menu", platform="instagram", tone="casual")
    r2 = generate_caption(topic="Spring menu", platform="instagram", tone="casual")
    r3 = generate_caption(topic="Spring menu", platform="instagram", tone="casual")
    r4 = generate_caption(topic="Spring menu", platform="instagram", tone="casual")

    # Each call invoked ONLY 1 provider in strict round-robin order
    assert [c[0] for c in calls] == ["groq", "openrouter", "gemini", "groq"]
    assert [r["provider"] for r in (r1, r2, r3, r4)] == ["groq", "openrouter", "gemini", "groq"]
    assert all(len(r["candidates"]) == 1 for r in (r1, r2, r3, r4))
    assert all(r["selectionMode"] == "round_robin" for r in (r1, r2, r3, r4))
    assert all(r["fallbackUsed"] is False for r in (r1, r2, r3, r4))


def test_round_robin_skips_unconfigured_providers(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "sk-groq-test")
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.setenv("GEMINI_API_KEY", "sk-gemini-test")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    llm_providers.reset_round_robin()

    calls = []

    def fake_create_client(pid, timeout=None):
        return (
            _make_fake_client(reply_text=f"Caption from {pid}", calls=calls, pid=pid),
            f"{pid}-model",
            llm_providers.get_provider_label(pid),
        )

    monkeypatch.setattr(llm_providers, "create_client", fake_create_client)

    r1 = generate_caption(topic="Coffee")
    r2 = generate_caption(topic="Coffee")
    r3 = generate_caption(topic="Coffee")

    assert [r["provider"] for r in (r1, r2, r3)] == ["groq", "gemini", "groq"]
    assert [c[0] for c in calls] == ["groq", "gemini", "groq"]


def test_manual_selection_and_automatic_failover_with_notice(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "sk-groq-test")
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-or-test")
    monkeypatch.setenv("GEMINI_API_KEY", "sk-gemini-test")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    llm_providers.reset_round_robin()

    calls = []

    def fake_create_client(pid, timeout=None):
        if pid == "gemini":
            return (
                _make_fake_client(error=TimeoutError("Request timed out"), calls=calls, pid=pid),
                "gemini-model",
                "Google Gemini",
            )
        return (
            _make_fake_client(reply_text=f"Fallback copy from {pid}", calls=calls, pid=pid),
            f"{pid}-model",
            llm_providers.get_provider_label(pid),
        )

    monkeypatch.setattr(llm_providers, "create_client", fake_create_client)

    res = generate_caption(topic="Flash sale", model_provider="gemini")
    assert res["selectionMode"] == "manual"
    assert res["requestedProvider"] == "gemini"
    assert res["provider"] == "groq"
    assert res["fallbackUsed"] is True
    assert "Google Gemini" in res["fallbackNotice"]
    assert "Groq" in res["fallbackNotice"]
    assert [c[0] for c in calls] == ["gemini", "groq"]


def test_hashtags_repurpose_and_campaign_plan_honor_model_provider(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "sk-groq-test")
    monkeypatch.setenv("GEMINI_API_KEY", "sk-gemini-test")
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    llm_providers.reset_round_robin()

    def fake_create_client(pid, timeout=None):
        def _create(**kwargs):
            sys_msg = kwargs["messages"][0]["content"]
            if "valid json" in sys_msg.lower():
                text = (
                    '{"name":"Espresso Launch","strategySummary":"Launch plan",'
                    '"contentPillars":["Hook"],"posts":[{"dayOffset":0,"suggestedTime":"09:30",'
                    '"channel":"instagram","pillar":"Hook","title":"Launch",'
                    '"body":"Fresh roast!","hashtags":["#Coffee"]}]}'
                )
            elif "hashtags" in sys_msg.lower():
                text = "#Coffee #LocalRoast #MorningBrew"
            else:
                text = f"Generated by {pid}"
            return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=text))])

        client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=_create)))
        return client, f"{pid}-model", llm_providers.get_provider_label(pid)

    monkeypatch.setattr(llm_providers, "create_client", fake_create_client)

    tags_res = generate_hashtags("Fresh roasted coffee beans", model_provider="gemini")
    assert tags_res["provider"] == "gemini"
    assert tags_res["hashtags"] == ["#Coffee", "#LocalRoast", "#MorningBrew"]

    rep_res = repurpose_content("Big launch today!", "twitter", ["linkedin"], model_provider="groq")
    assert rep_res["provider"] == "groq"
    assert rep_res["repurposed"]["linkedin"] == "Generated by groq"

    plan_res = generate_campaign_plan(
        goal="Launch espresso blend",
        channels=["instagram"],
        model_provider="gemini",
    )
    assert plan_res["provider"] == "gemini"
    assert len(plan_res["posts"]) == 1
