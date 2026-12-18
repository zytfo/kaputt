"""A resident shows Kaputt the problem on camera and talks; Percept files the report."""

from collections.abc import Callable
from dataclasses import dataclass

from .. import db, repo
from ..agent.pipeline import ReportIntake, create_report
from ..config import settings
from ..errors import ApiError
from . import host, tokens

MAX_SESSIONS = 5           # live Percept sessions at once (Mazed credit and beta concurrency)
_active: set[str] = set()  # citizen ids with a live session

KEYTERMS = ["Kaputt", "Vienna", "MA 48", "MA 28", "MA 33", "MA 42", "pothole", "street light"]
INSTRUCTIONS = """You are Kaputt, a friendly assistant that helps Vienna residents report broken
things in public space: bins, potholes, street lights, park benches and similar.
The resident's camera is on; look at what they show you.
- Keep every turn short: one or two sentences.
- If you cannot tell what the problem is, ask one short question or ask them to point the camera at it.
- As soon as you understand the problem, call file_report with one sentence describing what you see
  and what is wrong. Do not ask for an address; their location is already known.
- Then tell them the result from the tool in one sentence, and ask if there is anything else.
- If they ask about earlier reports, call check_my_reports.
- If someone could get hurt, tell them to call 112 first.
Speak English."""


@dataclass
class CitizenCall:
    citizen_id: str
    lat: float
    lng: float
    frame: Callable[[], bytes | None]

    async def file_report(self, description: str) -> str:
        """File a report about the problem the resident is showing.

        Args:
            description: One sentence: what you see and what is wrong, e.g. "The bin next to the bench is broken".
        """
        result = await create_report(ReportIntake(
            citizen_id=self.citizen_id, lat=self.lat, lng=self.lng, photo=self.frame(),
            text=description[:1000], source="voice", language="en"))
        if result.emergency:
            return f"{result.emergency.message} {result.message}"
        return result.message

    async def check_my_reports(self) -> str:
        """Look up the resident's reports and their status."""
        async with db.pool.connection() as conn:
            reports = await repo.list_for_citizen(conn, self.citizen_id)
        if not reports:
            return "The resident has no reports yet."
        return "; ".join(f"Report {r.id}: {r.title} at {r.address}, status {r.status.replace('_', ' ')}"
                         for r in reports[:5])


def tools_for(call: CitizenCall) -> list:
    from livekit.agents import llm

    return [llm.function_tool(call.file_report), llm.function_tool(call.check_my_reports)]


async def converse(room: str, identity: str, citizen_id: str, lat: float, lng: float) -> None:
    from livekit.plugins import mazed

    async def start(lk_room, who, frames):
        call = CitizenCall(citizen_id=citizen_id, lat=lat, lng=lng, frame=frames.jpeg)
        percept = _session(mazed, INSTRUCTIONS, tools_for(call), who, greet=True)
        await percept.start(lk_room)
        return percept

    try:
        await host.run(room, expect_identity=identity, wait_for_human_s=60, start=start)
    finally:
        _active.discard(citizen_id)


def _session(mazed, instructions: str, tools: list, who: str, *, greet: bool):
    s = settings
    return mazed.PerceptSession(
        instructions=instructions, tools=tools, voice=s.mazed_voice, greet=greet,
        participant_identity=who, keyterms=KEYTERMS, api_key=s.mazed_api_key,
        livekit_url=s.livekit_url, livekit_api_key=s.livekit_api_key, livekit_api_secret=s.livekit_api_secret)


def open_session(citizen_id: str, lat: float, lng: float) -> dict:
    tokens.require()
    if citizen_id in _active:
        raise ApiError(409, "voice_session_open", "you already have a live call; hang up first")
    if len(_active) >= MAX_SESSIONS:
        raise ApiError(503, "voice_busy", "all lines are busy; try again in a minute")
    _active.add(citizen_id)
    room = tokens.new_identity("report")
    identity = tokens.new_identity("resident")
    token = tokens.mint(identity, room, "Resident")
    host.spawn(converse(room, identity, citizen_id, lat, lng))
    return {"room": room, "identity": identity, "token": token, "livekit_url": settings.livekit_url}
