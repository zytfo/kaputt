from typing import Any

from anthropic import AsyncAnthropic
from pydantic import BaseModel

from ...images import detect_image_type, to_base64
from .base import LlmError


class AnthropicProvider:
    name = "anthropic"

    def __init__(self, api_key: str, vision_model: str, text_model: str):
        self.client = AsyncAnthropic(api_key=api_key, timeout=30, max_retries=0)
        self.vision_model, self.text_model = vision_model, text_model

    async def complete_json(
        self, *, system: str, user: str, images: list[bytes], schema: type[BaseModel]
    ) -> dict[str, Any]:
        content: list[dict] = [
            {"type": "image", "source": {"type": "base64",
                                         "media_type": detect_image_type(img) or "image/jpeg",
                                         "data": to_base64(img)}}
            for img in images
        ]
        content.append({"type": "text", "text": user})
        response = await self.client.messages.parse(
            model=self.vision_model if images else self.text_model,
            max_tokens=4000,
            system=system,
            messages=[{"role": "user", "content": content}],
            output_format=schema,
        )
        if response.stop_reason == "refusal" or response.parsed_output is None:
            raise LlmError(f"no structured output (stop_reason={response.stop_reason})")
        return response.parsed_output.model_dump()

    async def complete_text(self, *, system: str, user: str) -> str:
        response = await self.client.messages.create(
            model=self.text_model,
            max_tokens=4000,
            system=system,
            messages=[{"role": "user", "content": user}],
        )
        if response.stop_reason == "refusal":
            raise LlmError("refusal")
        text = "".join(b.text for b in response.content if b.type == "text").strip()
        if not text:
            raise LlmError("empty response")
        return text
