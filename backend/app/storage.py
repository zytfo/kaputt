from .config import settings

EXTENSIONS = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}


def save(data: bytes, name: str) -> str:
    """Write a file to the uploads dir and return its public path."""
    settings.uploads_dir.mkdir(parents=True, exist_ok=True)
    (settings.uploads_dir / name).write_bytes(data)
    return f"/uploads/{name}"
