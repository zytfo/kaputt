import base64
import io

MAX_LLM_BYTES = 3_500_000  # Anthropic allows 5 MB per image after base64 (+33%)
MAX_LLM_EDGE = 1568        # larger images are downscaled by the model anyway


def detect_image_type(data: bytes) -> str | None:
    """Media type from magic bytes; only the formats every LLM provider accepts."""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def to_base64(data: bytes) -> str:
    return base64.b64encode(data).decode()


def for_llm(data: bytes) -> bytes:
    """Photo as sent to a model: unchanged when small, otherwise downscaled to a JPEG."""
    if len(data) <= MAX_LLM_BYTES:
        return data
    from PIL import Image

    img = Image.open(io.BytesIO(data))
    img.thumbnail((MAX_LLM_EDGE, MAX_LLM_EDGE))
    out = io.BytesIO()
    img.convert("RGB").save(out, "JPEG", quality=85)
    return out.getvalue()
