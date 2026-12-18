from datetime import datetime

from fastapi import APIRouter, Depends, Response
from pydantic import UUID4, BaseModel, Field

from .. import db
from ..auth import require_admin
from ..config import settings
from ..errors import ApiError
from ..models import VoiceReceipt
from ..voice import citizen, receipts, tokens

router = APIRouter(prefix="/api")


class VoiceSessionIn(BaseModel):
    citizen_id: UUID4
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


class VoiceRoom(BaseModel):
    room: str
    identity: str
    token: str
    livekit_url: str
    receipt_available: bool = False


@router.post("/voice/sessions", status_code=201, response_model=VoiceRoom)
async def start_voice_session(body: VoiceSessionIn):
    """Show & tell: the resident joins a LiveKit room where Percept-1 sees and hears them."""
    return citizen.open_session(str(body.citizen_id), body.lat, body.lng)


@router.get("/voice/sessions/{room}/receipt", response_model=VoiceReceipt)
async def voice_receipt(room: str, citizen_id: UUID4, response: Response):
    """Only results for this resident and room, even after LiveKit disconnects."""
    response.headers["Cache-Control"] = "private, no-store"
    return receipts.get(room, str(citizen_id))


@router.post("/admin/voice/rooms/{room}/token", response_model=VoiceRoom, dependencies=[Depends(require_admin)])
async def department_phone(room: str):
    """The department answers an open call from the admin app."""
    tokens.require()
    async with db.pool.connection() as conn:
        call = await (await conn.execute(
            """select c.id, r.department from calls c join reports r on r.id = c.report_id
               where c.external_call_id = %s and c.outcome is null""", (room,))).fetchone()
    if not call:
        raise ApiError(404, "not_found", "no open call in this room")
    identity = tokens.new_identity(f"dept-{(call['department'] or 'operator').lower()}")
    return VoiceRoom(room=room, identity=identity, livekit_url=settings.livekit_url,
                     token=tokens.mint(identity, room, call["department"] or "Operator"))


class VoiceStatus(BaseModel):
    show_and_tell: bool
    live_department_calls: bool
    language: str


@router.get("/voice/status", response_model=VoiceStatus)
async def voice_status():
    """What the apps should show: the Show & tell button and the department phone."""
    from .. import providers

    ready = tokens.configured() and bool(settings.mazed_api_key)
    return VoiceStatus(show_and_tell=ready, live_department_calls=ready and providers.active("voice") == "mazed",
                       language="en")


class OpenCall(BaseModel):
    call_id: int
    room: str
    report_id: int
    department: str
    title: str
    started_at: datetime


@router.get("/admin/voice/calls", response_model=list[OpenCall], dependencies=[Depends(require_admin)])
async def open_calls():
    """Calls waiting for the department to pick up, oldest first (for a page opened after call_started)."""
    async with db.pool.connection() as conn:
        rows = await (await conn.execute(
            """select c.id as call_id, c.external_call_id as room, r.id as report_id, r.department,
                      r.title, c.created_at as started_at
               from calls c join reports r on r.id = c.report_id
               where c.outcome is null and c.external_call_id like 'call-%%'
               order by c.created_at, c.id limit 50""")).fetchall()
    return [OpenCall(**r) for r in rows]
