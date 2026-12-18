from typing import Any, Protocol

from pydantic import BaseModel


class LlmError(Exception):
    """A provider failed to answer (network, refusal, empty output)."""


class LlmProvider(Protocol):
    name: str

    async def complete_json(
        self, *, system: str, user: str, images: list[bytes], schema: type[BaseModel]
    ) -> dict[str, Any]:
        """Return a dict meant to match `schema`; the router validates it."""
        ...

    async def complete_text(self, *, system: str, user: str) -> str: ...
