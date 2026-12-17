import json
import re
from dotenv import load_dotenv

from app.services.llm_providers import (
    create_client,
    execute_with_failover,
    is_provider_configured,
    PRIMARY_PROVIDER_IDS,
)

load_dotenv()


def _get_llm_client():
    """Return the first configured (client, model) pair (legacy helper)."""
    for pid in (*PRIMARY_PROVIDER_IDS, "openai"):
        if is_provider_configured(pid):
            try:
                client, model, _label = create_client(pid, timeout=8.0)
                return client, model
            except Exception:
                continue
    return None, None


def screen_sensitivity(
    topic: str, snippet: str = "", sensitivity_level: str = "standard"
) -> dict:
    """
    LLM-backed sensitivity classifier.
    Note: Fast-path regex screening runs locally in the Node.js backend
    (backend/src/services/guardrails/sensitivityFilter.js) before calling this service.
    """
    full_text = " — ".join(part for part in [topic, snippet] if part).strip()
    if not full_text:
        return {
            "isSensitive": False,
            "category": None,
            "confidence": 0.0,
            "reason": None,
            "source": "validation",
        }

    prompt = (
        "You are a brand safety filter for social media. Determine if the following "
        "trend topic/news involves a real-world tragedy, natural disaster, death/casualty, "
        "armed conflict, severe scandal, or crisis that would make marketing or "
        "commercial posts insensitive or tone-deaf. Ignore harmless figurative idioms "
        "like 'killing it', 'crash course', or 'to die for'.\n\n"
        f"Sensitivity level: {sensitivity_level}\n"
        f"Topic: {full_text}\n\n"
        "Respond strictly in JSON format, with the reason written in English:\n"
        '{"isSensitive": boolean, "category": string or null, "reason": string or null}'
    )

    def _invoke(client, model, _provider_id, _label):
        response = client.chat.completions.create(
            model=model,
            messages=[{"role": "user", "content": prompt}],
            temperature=0.0,
        )
        content = (response.choices[0].message.content or "").strip()
        json_match = re.search(r"\{.*\}", content, flags=re.DOTALL)
        if not json_match:
            return None
        data = json.loads(json_match.group(0))
        return {
            "isSensitive": bool(data.get("isSensitive")),
            "category": data.get("category"),
            "confidence": 0.92,
            "reason": data.get("reason"),
            "source": "llm",
        }

    result, meta = execute_with_failover(_invoke, timeout=8.0)
    if result:
        return {
            **result,
            "provider": meta["provider"],
            "model": meta["model"],
        }

    return {
        "isSensitive": False,
        "category": None,
        "confidence": 0.1,
        "reason": None,
        "source": "fallback",
    }


def evaluate_tone(content: str, target_tones: list, strictness: str = "moderate") -> dict:
    if not content:
        return {
            "passed": False,
            "score": 0.0,
            "detectedTone": "none",
            "critique": "Draft content is empty.",
            "suggestions": ["Add text to evaluate brand tone."],
            "source": "validation",
        }

    tones = target_tones if target_tones else ["professional"]
    prompt = (
        f"Evaluate if the following social media draft matches the brand tones: "
        f"{', '.join(tones)}.\n"
        f"Strictness level: {strictness}.\n\n"
        f'Draft:\n"""{content}"""\n\n'
        "Respond strictly in JSON format, with the critique and suggestions "
        "written in English, using keys:\n"
        '{"passed": bool, "score": float (0.0 to 1.0), "detectedTone": str, '
        '"critique": str or null, "suggestions": list of str}'
    )

    def _invoke(client, model, _provider_id, _label):
        response = client.chat.completions.create(
            model=model,
            messages=[{"role": "user", "content": prompt}],
            temperature=0.1,
        )
        raw = (response.choices[0].message.content or "").strip()
        json_match = re.search(r"\{.*\}", raw, flags=re.DOTALL)
        if not json_match:
            return None
        data = json.loads(json_match.group(0))
        return {
            "passed": bool(data.get("passed", True)),
            "score": float(data.get("score", 0.85)),
            "detectedTone": data.get("detectedTone", ", ".join(tones)),
            "critique": data.get("critique"),
            "suggestions": data.get("suggestions", []),
            "source": "llm",
        }

    result, meta = execute_with_failover(_invoke, timeout=8.0)
    if result:
        return {
            **result,
            "provider": meta["provider"],
            "model": meta["model"],
        }

    # Fallback when no LLM key is configured or the upstream call fails
    return {
        "passed": True,
        "score": 0.85,
        "detectedTone": tones[0],
        "critique": None,
        "suggestions": [],
        "source": "fallback",
    }
