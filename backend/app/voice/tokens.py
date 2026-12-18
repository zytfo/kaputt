"""LiveKit access tokens, minted here so secrets stay on the server."""

import uuid
from datetime import timedelta

from livekit import api

from ..config import settings
from ..errors import ApiError

TOKEN_TTL = timedelta(hours=1)


def configured() -> bool:
    s = settings
    return bool(s.mazed_api_key and s.livekit_url and s.livekit_api_key and s.livekit_api_secret)


def require() -> None:
    if not configured():
        raise ApiError(503, "voice_unavailable",
                       "voice is not configured: set MAZED_API_KEY and LIVEKIT_* in .env")


def new_identity(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:8]}"


def mint(identity: str, room: str, name: str, *, agent: bool = False) -> str:
    grants = api.VideoGrants(room_join=True, room=room, can_publish=True, can_subscribe=True,
                             can_publish_data=True)
    token = (api.AccessToken(settings.livekit_api_key, settings.livekit_api_secret)
             .with_identity(identity).with_name(name).with_grants(grants).with_ttl(TOKEN_TTL))
    if agent:
        token = token.with_kind("agent")
    return token.to_jwt()
