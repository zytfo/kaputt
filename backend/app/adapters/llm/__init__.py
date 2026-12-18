"""LLM access for the agent. Agent code calls `vision()` / `text()` and never imports a provider."""

import asyncio
import logging
from typing import Any

from pydantic import BaseModel, ValidationError

from ...config import settings
from ...images import for_llm
from ...models import ProviderSlot
from .base import LlmError, LlmProvider
from .fake import FakeProvider

log = logging.getLogger(__name__)
KNOWN = ["anthropic", "grok", "openai", "fake"]
CALL_TIMEOUT_S = 30.0  # one model call; a hanging provider is cut off and the next one tried


class LlmUnavailable(Exception):
    """Every provider in the chain failed."""


class LlmRouter:
    """Tries providers in order; each gets one retry before falling back to the next."""

    def __init__(self, order: list[str], providers: dict[str, LlmProvider]):
        self.order = [n for n in order if n in providers]
        self.providers = providers
        self.last_errors: list[str] = []

    async def complete_json(self, *, system: str, user: str, images: list[bytes],
                            schema: type[BaseModel]) -> Any:
        images = [await asyncio.to_thread(for_llm, img) for img in images]

        async def call(p: LlmProvider):
            raw = await p.complete_json(system=system, user=user, images=images, schema=schema)
            return schema.model_validate(raw)

        return await self._walk(call)

    async def complete_text(self, *, system: str, user: str) -> str:
        return await self._walk(lambda p: p.complete_text(system=system, user=user))

    async def _walk(self, call):
        self.last_errors = []
        for name in self.order:
            kind = "error"
            for _ in range(2):
                try:
                    return await asyncio.wait_for(call(self.providers[name]), CALL_TIMEOUT_S)
                except ValidationError:
                    kind = "validation"
                except asyncio.TimeoutError:
                    kind = "timeout"
                    log.warning("llm provider %s timed out", name)
                    break  # do not wait twice on a hanging provider
                except Exception as e:  # provider/network/refusal: try again, then fall back
                    kind = "error"
                    log.warning("llm provider %s failed: %s", name, e)
            self.last_errors.append(f"{name}: {kind}")
        raise LlmUnavailable("; ".join(self.last_errors) or "no LLM provider configured")


def configured_providers() -> dict[str, LlmProvider]:
    s = settings
    providers: dict[str, LlmProvider] = {}
    # The fake provider answers from keywords and would approve any fix, so it is used
    # only when explicitly named (tests, offline demo), never as a silent last resort.
    named = {s.llm_vision, s.llm_text, *(n.strip() for n in s.llm_fallback.split(","))}
    if "fake" in named:
        providers["fake"] = FakeProvider()
    if s.anthropic_api_key:
        from .anthropic import AnthropicProvider

        providers["anthropic"] = AnthropicProvider(
            s.anthropic_api_key, s.anthropic_vision_model, s.anthropic_text_model)
    if s.xai_api_key and s.xai_vision_model and s.xai_text_model:
        from .openai_compat import OpenAICompatProvider

        providers["grok"] = OpenAICompatProvider(
            "grok", s.xai_api_key, s.xai_vision_model, s.xai_text_model, base_url="https://api.x.ai/v1")
    if s.openai_api_key and s.openai_model:
        from .openai_compat import OpenAICompatProvider

        providers["openai"] = OpenAICompatProvider("openai", s.openai_api_key, s.openai_model, s.openai_model)
    return providers


_providers: dict[str, LlmProvider] | None = None
_active = {"llm_vision": settings.llm_vision, "llm_text": settings.llm_text}


def _registry() -> dict[str, LlmProvider]:
    global _providers
    if _providers is None:
        _providers = configured_providers()
    return _providers


def _router(slot: str) -> LlmRouter:
    fallback = [n.strip() for n in settings.llm_fallback.split(",") if n.strip()]
    order = [_active[slot]] + [n for n in fallback if n != _active[slot]]
    return LlmRouter(order, _registry())


def vision() -> LlmRouter:
    return _router("llm_vision")


def text() -> LlmRouter:
    return _router("llm_text")


def available() -> list[str]:
    return [n for n in KNOWN if n in _registry()]


def set_active(slot: str, name: str) -> None:
    if slot not in _active:
        raise KeyError(slot)
    if name not in available():
        raise ValueError(name)
    _active[slot] = name


def slot_state(slot: str) -> ProviderSlot:
    name = _active[slot]
    model = {
        "anthropic": settings.anthropic_vision_model if slot == "llm_vision" else settings.anthropic_text_model,
        "grok": settings.xai_vision_model if slot == "llm_vision" else settings.xai_text_model,
        "openai": settings.openai_model,
    }.get(name)
    return ProviderSlot(active=name, model=model or None, available=available())


__all__ = ["LlmError", "LlmRouter", "LlmUnavailable", "available", "set_active", "slot_state",
           "text", "vision"]
