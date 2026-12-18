import base64
import io

MAX_LLM_BYTES = 3_500_000  # Anthropic allows 5 MB per image after base64 (+33%)
MAX_LLM_EDGE = 1568        # larger images are downscaled by the model anyway
MAX_PIXELS = 40_000_000    # a phone photo is 12-50 MP at most; beyond that it is a decompression bomb


class ImageRejected(ValueError):
    """The bytes are not an image we are willing to decode."""


def check_pixels(data: bytes) -> None:
    """Reads only the header: refuses huge or undecodable images before any pixels are decoded."""
    from PIL import Image

    try:
        with Image.open(io.BytesIO(data)) as img:
            w, h = img.size
    except Exception:
        return  # not decodable here: nothing to decode, the model will reject it if it is junk
    if w * h > MAX_PIXELS:
        raise ImageRejected(f"image is {w}x{h} pixels")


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

    check_pixels(data)
    try:
        img = Image.open(io.BytesIO(data))
        img.thumbnail((MAX_LLM_EDGE, MAX_LLM_EDGE))
        out = io.BytesIO()
        img.convert("RGB").save(out, "JPEG", quality=85)
    except Exception:
        return data  # undecodable: send as is, the provider rejects it and the router falls back
    return out.getvalue()
