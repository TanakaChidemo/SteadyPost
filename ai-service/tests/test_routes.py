from types import SimpleNamespace

from app.main import create_app
from app.services import llm_providers


def test_health_endpoint():
    app = create_app()
    client = app.test_client()
    res = client.get("/health")
    assert res.status_code == 200
    data = res.get_json()
    assert data["status"] == "ok"


def test_models_endpoint(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "sk-groq-live")
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.setenv("GEMINI_API_KEY", "sk-gemini-live")

    app = create_app()
    client = app.test_client()
    res = client.get("/generate/models")
    assert res.status_code == 200
    data = res.get_json()
    assert data["order"] == ["groq", "openrouter", "gemini"]
    by_id = {m["id"]: m for m in data["models"]}
    assert by_id["groq"]["configured"] is True
    assert by_id["openrouter"]["configured"] is False
    assert by_id["gemini"]["configured"] is True


def test_caption_rejects_invalid_model_provider():
    app = create_app()
    client = app.test_client()
    res = client.post(
        "/generate/caption",
        json={"topic": "Coffee launch", "modelProvider": "nonexistent"},
    )
    assert res.status_code == 400
    assert "Unsupported modelProvider" in res.get_json()["error"]


def test_caption_manual_model_provider(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "sk-gemini-live")
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)

    def fake_create_client(pid, timeout=None):
        client = SimpleNamespace(
            chat=SimpleNamespace(
                completions=SimpleNamespace(
                    create=lambda **kwargs: SimpleNamespace(
                        choices=[
                            SimpleNamespace(
                                message=SimpleNamespace(content=f"Copy from {pid}")
                            )
                        ]
                    )
                )
            )
        )
        return client, f"{pid}-test-model", llm_providers.get_provider_label(pid)

    monkeypatch.setattr(llm_providers, "create_client", fake_create_client)

    app = create_app()
    client = app.test_client()
    res = client.post(
        "/generate/caption",
        json={"topic": "Coffee launch", "platform": "instagram", "modelProvider": "gemini"},
    )
    assert res.status_code == 200
    data = res.get_json()
    assert data["provider"] == "gemini"
    assert data["selectionMode"] == "manual"
    assert data["fallbackUsed"] is False
    assert len(data["candidates"]) == 1


def test_variants_missing_idea():
    app = create_app()
    client = app.test_client()
    res = client.post("/generate/variants", json={})
    assert res.status_code == 400
    data = res.get_json()
    assert "error" in data


def test_variants_oversized_idea():
    app = create_app()
    client = app.test_client()
    long_idea = "x" * 5001
    res = client.post("/generate/variants", json={"idea": long_idea})
    assert res.status_code == 400
    data = res.get_json()
    assert "exceeds limit" in data["error"]


def test_variants_success(monkeypatch):
    for key in ("GROQ_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY", "OPENAI_API_KEY"):
        monkeypatch.delenv(key, raising=False)
    app = create_app()
    client = app.test_client()
    res = client.post(
        "/generate/variants",
        json={
            "idea": "New espresso roast launch this weekend",
            "channels": ["instagram", "facebook"],
            "tone": "casual",
        },
    )
    assert res.status_code == 200
    data = res.get_json()
    assert "variants" in data
    assert len(data["variants"]) == 2
    assert data["variants"][0]["channel"] == "instagram"
    assert data["variants"][1]["channel"] == "facebook"


def test_variants_unknown_channels_only():
    app = create_app()
    client = app.test_client()
    res = client.post(
        "/generate/variants",
        json={"idea": "Testing unknown channel rejection", "channels": ["tiktok"]},
    )
    assert res.status_code == 400
    data = res.get_json()
    assert "error" in data


def test_campaign_plan_missing_goal():
    app = create_app()
    client = app.test_client()
    res = client.post("/generate/campaign-plan", json={})
    assert res.status_code == 400
    assert "error" in res.get_json()


def test_campaign_plan_success_and_gbp_normalization(monkeypatch):
    for key in ("GROQ_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY", "OPENAI_API_KEY"):
        monkeypatch.delenv(key, raising=False)

    app = create_app()
    client = app.test_client()
    res = client.post(
        "/generate/campaign-plan",
        json={
            "goal": "Promote our new weekend espresso workshop",
            "channels": ["instagram", "google_business"],
            "startDate": "2026-12-10T09:00:00Z",
            "endDate": "2026-12-16T23:59:59Z",
            "totalPosts": 5,
            "tone": "friendly",
            "businessProfile": {
                "businessType": "Coffee Roaster",
                "offer": "Hands-on espresso workshops",
                "audience": "Home baristas",
            },
        },
    )
    assert res.status_code == 200
    data = res.get_json()
    assert len(data["posts"]) == 5
    assert data["provider"] == "template"
    channels = {p["channel"] for p in data["posts"]}
    assert "instagram" in channels
    assert "gbp" in channels
    assert all(0 <= p["dayOffset"] <= 6 for p in data["posts"])


def test_campaign_plan_unknown_channels():
    app = create_app()
    client = app.test_client()
    res = client.post(
        "/generate/campaign-plan",
        json={"goal": "Launch promo", "channels": ["tiktok"]},
    )
    assert res.status_code == 400
    assert "error" in res.get_json()
