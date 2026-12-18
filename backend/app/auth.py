import hmac

from fastapi import Header

from .config import settings
from .errors import ApiError

PLACEHOLDER_SECRETS = {"", "change-me"}
MIN_SECRET_LENGTH = 8


def is_safe_secret(value: str) -> bool:
    return value not in PLACEHOLDER_SECRETS and len(value) >= MIN_SECRET_LENGTH


async def require_admin(x_admin_token: str | None = Header(default=None)) -> None:
    # Fail closed: a missing or placeholder ADMIN_TOKEN locks the admin API for everyone.
    if not is_safe_secret(settings.admin_token):
        raise ApiError(503, "admin_token_not_configured", "set ADMIN_TOKEN (8+ chars) in .env")
    if not x_admin_token or not hmac.compare_digest(x_admin_token, settings.admin_token):
        raise ApiError(401, "unauthorized", "unauthorized")
