"""Every prompt tells the model to write in English (the app is English-only),
so foreign-language input, such as a business profile prefilled from a website
in another language, doesn't produce posts in that language."""

from types import SimpleNamespace

import pytest

from app.services import content_generator as cg


class RecordingClient:
    """A stand-in OpenAI client that records the messages it's sent."""

    def __init__(self, reply="Fresh bread today."):
        self.sent = []
        self.reply = reply
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    def _create(self, model, messages, temperature=None, **_):
        self.sent.append(messages)
        message = SimpleNamespace(content=self.reply)
        return SimpleNamespace(choices=[SimpleNamespace(message=message)])


@pytest.fixture
def client(monkeypatch):
    fake = RecordingClient()
    monkeypatch.setattr(cg, "_get_active_model_and_client", lambda: (fake, "test-model", "test"))
    return fake


def system_prompts(client):
    return [m["content"] for messages in client.sent for m in messages if m["role"] == "system"]


ARABIC_OFFER = "يمكنك إنشاء حساب أو تسجيل الدخول إلى فيسبوك"


def test_variants_are_asked_for_in_english(client):
    cg.generate_variants(
        idea="New sourdough loaf",
        channels=["instagram", "facebook"],
        tone="casual",
        business_profile={"businessType": "Bakery", "audience": "Families", "offer": ARABIC_OFFER},
    )
    prompts = system_prompts(client)
    assert prompts, "the model was never called"
    assert all("Write in English" in p for p in prompts)


def test_repurposing_is_asked_for_in_english(client):
    result = cg.repurpose_content("Fresh bread daily", "instagram", ["facebook"])
    assert result  # used to fail before reaching the model
    assert all("Write in English" in p for p in system_prompts(client))


def test_hashtags_are_asked_for_in_english(client):
    client.reply = "#Bakery #Sourdough"
    cg.generate_hashtags("Fresh bread daily", "instagram")
    assert all("English" in p for p in system_prompts(client))


def test_caption_prompt_asks_for_english(monkeypatch):
    seen = []

    def provider(messages):
        seen.append(messages)
        raise RuntimeError("not configured")

    for name in ("_generate_with_groq", "_generate_with_openrouter", "_generate_with_gemini"):
        monkeypatch.setattr(cg, name, provider)
    cg.generate_caption("New sourdough loaf", "instagram", "casual")
    assert seen and all("Write in English" in m[0]["content"] for m in seen)
