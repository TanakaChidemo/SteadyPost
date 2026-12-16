import os
import threading
from typing import Any, Callable

from dotenv import load_dotenv
from openai import OpenAI

load_dotenv()

PRIMARY_PROVIDER_IDS = ("groq", "openrouter", "gemini")

PROVIDER_SPECS: dict[str, dict[str, Any]] = {
    "groq": {
        "id": "groq",
        "label": "Groq",
        "env_key": "GROQ_API_KEY",
        "model_env": "GROQ_MODEL",
        "default_model": "openai/gpt-oss-20b",
        "base_url": "https://api.groq.com/openai/v1",
        "default_headers": None,
        "timeout": 12.0,
    },
    "openrouter": {
        "id": "openrouter",
        "label": "OpenRouter",
        "env_key": "OPENROUTER_API_KEY",
        "model_env": "OPENROUTER_MODEL",
        "default_model": "openrouter/auto",
        "base_url": "https://openrouter.ai/api/v1",
        "default_headers": {
            "HTTP-Referer": "http://localhost:3000",
            "X-Title": "SteadyPost",
        },
        "timeout": 14.0,
    },
    "gemini": {
        "id": "gemini",
        "label": "Google Gemini",
        "env_key": "GEMINI_API_KEY",
        "model_env": "GEMINI_MODEL",
        "default_model": "gemini-3.5-flash",
        "base_url": "https://generativelanguage.googleapis.com/v1beta/openai/",
        "default_headers": None,
        "timeout": 12.0,
    },
    "openai": {
        "id": "openai",
        "label": "OpenAI",
        "env_key": "OPENAI_API_KEY",
        "model_env": "OPENAI_MODEL",
        "default_model": "gpt-4o-mini",
        "base_url": None,
        "default_headers": None,
        "timeout": 12.0,
    },
}

_rr_lock = threading.Lock()
_rr_counter = 0


def reset_round_robin() -> None:
    """Reset the in-process round-robin counter (primarily for deterministic tests)."""
    global _rr_counter
    with _rr_lock:
        _rr_counter = 0


def is_configured(key: str | None) -> bool:
    """Validate whether an API key has been set with a real value."""
    if not key:
        return False
    k = key.strip()
    return bool(k and not k.startswith("your_") and k != "placeholder")


def get_provider_label(provider_id: str | None) -> str:
    if not provider_id:
        return "AI"
    spec = PROVIDER_SPECS.get(provider_id)
    return spec["label"] if spec else provider_id.capitalize()


def get_provider_model(provider_id: str) -> str:
    spec = PROVIDER_SPECS[provider_id]
    return os.getenv(spec["model_env"], spec["default_model"])


def is_provider_configured(provider_id: str) -> bool:
    spec = PROVIDER_SPECS.get(provider_id)
    if not spec:
        return False
    return is_configured(os.getenv(spec["env_key"]))


def get_available_models() -> list[dict[str, Any]]:
    """Return metadata & configuration status for the 3 primary LLM providers."""
    models = []
    for pid in PRIMARY_PROVIDER_IDS:
        spec = PROVIDER_SPECS[pid]
        models.append(
            {
                "id": pid,
                "label": spec["label"],
                "model": get_provider_model(pid),
                "configured": is_provider_configured(pid),
            }
        )
    return models


def normalize_model_provider(model_provider: str | None) -> str | None:
    """Validate and normalize an incoming modelProvider value.

    Returns None for auto/omitted, or one of PRIMARY_PROVIDER_IDS.
    Raises ValueError on unrecognized provider names.
    """
    if model_provider is None:
        return None
    if not isinstance(model_provider, str):
        raise ValueError(
            f"Unsupported modelProvider: '{model_provider}'. "
            f"Supported: auto, {', '.join(PRIMARY_PROVIDER_IDS)}"
        )
    cleaned = model_provider.strip().lower()
    if not cleaned or cleaned == "auto":
        return None
    if cleaned not in PRIMARY_PROVIDER_IDS:
        raise ValueError(
            f"Unsupported modelProvider: '{model_provider}'. "
            f"Supported: auto, {', '.join(PRIMARY_PROVIDER_IDS)}"
        )
    return cleaned


def create_client(provider_id: str, timeout: float | None = None) -> tuple[OpenAI, str, str]:
    """Instantiate an OpenAI-compatible client for a configured provider."""
    spec = PROVIDER_SPECS[provider_id]
    api_key = os.getenv(spec["env_key"])
    if not is_configured(api_key):
        raise RuntimeError(f"{spec['env_key']} is not configured in ai-service/.env")

    kwargs: dict[str, Any] = {
        "api_key": api_key,
        "timeout": timeout if timeout is not None else spec["timeout"],
    }
    if spec.get("base_url"):
        kwargs["base_url"] = spec["base_url"]
    if spec.get("default_headers"):
        kwargs["default_headers"] = spec["default_headers"]

    client = OpenAI(**kwargs)
    return client, get_provider_model(provider_id), spec["label"]


def _ring_after(provider_id: str) -> list[str]:
    if provider_id not in PRIMARY_PROVIDER_IDS:
        return list(PRIMARY_PROVIDER_IDS)
    idx = PRIMARY_PROVIDER_IDS.index(provider_id)
    return list(PRIMARY_PROVIDER_IDS[idx + 1 :]) + list(PRIMARY_PROVIDER_IDS[:idx])


def build_attempt_order(
    model_provider: str | None = None,
    fallback_providers: list[str] | None = None,
    selection_mode: str | None = None,
) -> tuple[list[str], str, str | None]:
    """Determine the ordered list of providers to attempt for a single request.

    Returns (attempt_order, resolved_selection_mode, requested_provider).
    """
    global _rr_counter
    normalized = normalize_model_provider(model_provider)
    configured_primary = [pid for pid in PRIMARY_PROVIDER_IDS if is_provider_configured(pid)]

    if normalized is not None:
        resolved_mode = (
            selection_mode
            if selection_mode in ("round_robin", "manual")
            else "manual"
        )
        requested = normalized
        order: list[str] = [normalized]

        if isinstance(fallback_providers, list) and fallback_providers:
            backup_candidates = [
                str(p).strip().lower()
                for p in fallback_providers
                if isinstance(p, str)
                and str(p).strip().lower() in PRIMARY_PROVIDER_IDS
                and str(p).strip().lower() != normalized
            ]
        else:
            backup_candidates = _ring_after(normalized)

        for candidate in backup_candidates:
            if candidate not in order and is_provider_configured(candidate):
                order.append(candidate)
    else:
        resolved_mode = "round_robin"
        if configured_primary:
            with _rr_lock:
                start_idx = _rr_counter % len(configured_primary)
                _rr_counter += 1
            order = configured_primary[start_idx:] + configured_primary[:start_idx]
            requested = order[0]
        else:
            order = []
            requested = None

    if is_provider_configured("openai") and "openai" not in order:
        order.append("openai")

    return order, resolved_mode, requested


def _short_failure_reason(attempt: dict[str, Any] | None) -> str:
    if not attempt:
        return "was unavailable"
    if attempt.get("status") == "not_configured":
        return "is not configured"
    err_text = str(attempt.get("error") or "").lower()
    if "timeout" in err_text or "timed out" in err_text:
        return "timed out"
    if "429" in err_text or "rate limit" in err_text or "quota" in err_text:
        return "hit a rate limit"
    return "was unavailable"


def build_fallback_notice(
    requested_provider: str | None,
    actual_provider: str | None,
    attempted_providers: list[dict[str, Any]],
) -> str | None:
    if actual_provider == "template":
        any_configured = any(
            a.get("status") != "not_configured" for a in attempted_providers
        )
        if not any_configured:
            return "No AI provider API keys are configured — using built-in template fallback."
        if requested_provider:
            req_label = get_provider_label(requested_provider)
            return (
                f"{req_label} and backup AI providers were unavailable — "
                "using built-in template fallback."
            )
        return "All configured AI providers were unavailable — using built-in template fallback."

    if requested_provider and actual_provider and actual_provider != requested_provider:
        req_attempt = next(
            (a for a in attempted_providers if a.get("provider") == requested_provider),
            None,
        )
        req_label = get_provider_label(requested_provider)
        actual_label = get_provider_label(actual_provider)
        reason = _short_failure_reason(req_attempt)
        return f"{req_label} {reason} — automatically switched to {actual_label}."

    return None


def execute_with_failover(
    invoke_fn: Callable[[OpenAI, str, str, str], Any],
    *,
    model_provider: str | None = None,
    fallback_providers: list[str] | None = None,
    selection_mode: str | None = None,
    timeout: float | None = None,
) -> tuple[Any, dict[str, Any]]:
    """Run `invoke_fn(client, model_name, provider_id, label)` against 1 provider at a time,
    failing over to the next configured provider automatically on error/unconfigured.

    Returns (result_or_none, metadata_dict).
    """
    attempt_order, resolved_mode, requested = build_attempt_order(
        model_provider=model_provider,
        fallback_providers=fallback_providers,
        selection_mode=selection_mode,
    )

    attempted: list[dict[str, Any]] = []

    for pid in attempt_order:
        spec = PROVIDER_SPECS[pid]
        model_name = get_provider_model(pid)
        label = spec["label"]

        if not is_provider_configured(pid):
            attempted.append(
                {
                    "provider": pid,
                    "label": label,
                    "model": model_name,
                    "status": "not_configured",
                    "error": f"{spec['env_key']} is not configured in ai-service/.env",
                }
            )
            continue

        try:
            client, model_name, label = create_client(pid, timeout=timeout)
            value = invoke_fn(client, model_name, pid, label)
            if value is None:
                raise RuntimeError("Empty or invalid response from model")

            attempted.append(
                {
                    "provider": pid,
                    "label": label,
                    "model": model_name,
                    "status": "success",
                    "error": None,
                }
            )
            fallback_used = bool(requested and pid != requested)
            fallback_notice = build_fallback_notice(requested, pid, attempted)
            return value, {
                "provider": pid,
                "label": label,
                "model": model_name,
                "requestedProvider": requested or pid,
                "selectionMode": resolved_mode,
                "fallbackUsed": fallback_used,
                "fallbackNotice": fallback_notice,
                "attemptedProviders": attempted,
            }
        except Exception as err:
            attempted.append(
                {
                    "provider": pid,
                    "label": label,
                    "model": model_name,
                    "status": "error",
                    "error": str(err),
                }
            )

    fallback_notice = build_fallback_notice(requested, "template", attempted)
    return None, {
        "provider": "template",
        "label": "Template Fallback",
        "model": "template-fallback",
        "requestedProvider": requested,
        "selectionMode": resolved_mode,
        "fallbackUsed": True,
        "fallbackNotice": fallback_notice,
        "attemptedProviders": attempted,
    }
