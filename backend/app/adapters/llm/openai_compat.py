from typing import Any

from openai import AsyncOpenAI
from pydantic import BaseModel

from ...images import detect_image_type, to_base64
from .base import LlmError


class OpenAICompatProvider:
    """Any OpenAI-compatible API: xAI Grok (base_url https://api.x.ai/v1) or OpenAI itself."""

    def __init__(self, name: str, api_key: str, vision_model: str, text_model: str,
                 base_url: str | None = None):
        self.name = name
        self.client = AsyncOpenAI(api_key=api_key, base_url=base_url, timeout=60, max_retries=1)
        self.vision_model, self.text_model = vision_model, text_model

    async def complete_json(
        self, *, system: str, user: str, images: list[bytes], schema: type[BaseModel]
    ) -> dict[str, Any]:
        content: list[dict] = [
            {"type": "image_url", "image_url": {
                "url": f"data:{detect_image_type(img) or 'image/jpeg'};base64,{to_base64(img)}"}}
            for img in images
        ]
        content.append({"type": "text", "text": user})
        completion = await self.client.chat.completions.parse(
            model=self.vision_model if images else self.text_model,
            messages=[{"role": "system", "content": system}, {"role": "user", "content": content}],
            response_format=schema,
        )
        parsed = completion.choices[0].message.parsed
        if parsed is None:
            raise LlmError("no structured output")
        return parsed.model_dump()

    async def complete_text(self, *, system: str, user: str) -> str:
        completion = await self.client.chat.completions.create(
            model=self.text_model,
            messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
        )
        text = (completion.choices[0].message.content or "").strip()
        if not text:
            raise LlmError("empty response")
        return text
