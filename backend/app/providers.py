"""Which implementation is active for each external dependency, switchable at runtime."""

from .adapters import llm
from .config import settings
from .errors import ApiError
from .models import Providers, ProviderSlot, SetProvidersIn

_other = {"voice": settings.voice, "chain": settings.chain}
OTHER_AVAILABLE = {"voice": ["fake"], "chain": ["fake"]}  # fuji lands in phase 2


def _available(slot: str) -> list[str]:
    if slot == "voice":
        from .voice import tokens

        return ["fake", "mazed"] if tokens.configured() else ["fake"]
    return OTHER_AVAILABLE[slot]


def active(slot: str) -> str:
    return _other[slot]


def state() -> Providers:
    return Providers(
        llm_vision=llm.slot_state("llm_vision"),
        llm_text=llm.slot_state("llm_text"),
        voice=ProviderSlot(active=_other["voice"], available=_available("voice")),
        chain=ProviderSlot(active=_other["chain"], available=_available("chain")),
    )


def update(body: SetProvidersIn) -> Providers:
    for slot, name in body.model_dump(exclude_none=True).items():
        if slot.startswith("llm_"):
            try:
                llm.set_active(slot, name)
            except ValueError:
                raise ApiError(400, "unknown_provider",
                               f"{name} is not configured; available: {', '.join(llm.available())}")
        else:
            if name not in _available(slot):
                raise ApiError(400, "unknown_provider", f"{name} is not available for {slot}")
            _other[slot] = name
    return state()
