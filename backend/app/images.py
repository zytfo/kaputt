import base64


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
