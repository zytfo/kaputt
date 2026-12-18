"""A resident shows Kaputt the problem on camera and talks; Percept files the report."""

import asyncio
from collections.abc import Callable
from dataclasses import dataclass

from .. import clock, db, repo
from ..agent.pipeline import ReportIntake, create_report
from ..config import settings
from ..errors import ApiError
from ..models import VoiceAttempt, VoiceReceipt
from . import host, receipts, tokens

MAX_SESSIONS = 5           # live Percept sessions at once (Mazed credit and beta concurrency)
_active: set[str] = set()  # citizen ids with a live session

KEYTERMS = ["Kaputt", "Vienna", "MA 48", "MA 28", "MA 33", "MA 42", "pothole", "street light"]
INSTRUCTIONS = """You are Kaputt, a friendly assistant that helps Vienna residents report broken
things in public space: bins, potholes, street lights, park benches and similar.
The resident's camera is on; look at what they show you.
- Keep every turn short: one or two sentences.
- Ask at most one clarifying question per issue. If it is still unclear, say no report was filed.
  Never ask anyone to approach a hazard or show it more closely.
- As soon as you understand the problem, call file_report with one sentence describing what you see
  and what is wrong. Do not ask for an address; their location is already known.
- Say the tool result immediately, including the report number and whether it was new or already
  existed. Never claim success without that result. Do not file the same issue twice.
- If they ask about earlier reports or when something will be fixed, call check_my_reports and
  tell them what it says, including any promised date. Never guess a date it does not give.
- If someone could get hurt, prioritize safety. For immediate danger, tell them to move away and
  call 112 from safety. Kaputt never contacts emergency services. For unattended luggage, advise
  alerting staff or security and avoiding contact. Do not keep asking questions or delay help.
  If you give safety guidance without filing, explicitly say no Kaputt report was filed.
- When they have nothing else (or say goodbye), say a short goodbye, then call end_call.
Speak English."""


@dataclass
class CitizenCall:
    citizen_id: str
    lat: float
    lng: float
    frame: Callable[[], bytes | None]
    ended: asyncio.Event | None = None
    receipt: VoiceReceipt | None = None

    async def end_call(self) -> str:
        """Hang up. Call this after you have said goodbye, when the resident has nothing else."""
        if self.ended is not None:
            self.ended.set()
        return "The call will end after your goodbye."

    async def file_report(self, description: str) -> str:
        """File a report about the problem the resident is showing.

        Args:
            description: One sentence: what you see and what is wrong, e.g. "The bin next to the bench is broken".
        """
        attempt = VoiceAttempt()
        if self.receipt is not None:
            if self.receipt.ended:
                return "The call ended. No new report was started."
            self.receipt.attempts.append(attempt)
        try:
            result = await create_report(ReportIntake(
                citizen_id=self.citizen_id, lat=self.lat, lng=self.lng, photo=self.frame(),
                text=description[:1000], source="voice", language="en"))
        except (Exception, asyncio.CancelledError):
            # A disconnect or a failure after commit can leave a real report.
            attempt.outcome = "unknown"
            attempt.message = "Filing unconfirmed. Check My reports before trying again."
            raise
        attempt.outcome = result.outcome
        attempt.message = result.message
        attempt.emergency = result.emergency
        if result.report is None:
            return f"No report filed. {result.message}"
        attempt.report_id, attempt.title = result.report.id, result.report.title
        action = "Filed report" if result.outcome == "created" else "Matched existing report"
        warning = f"{result.emergency.message} Kaputt has not called 112. " if result.emergency else ""
        return f"{warning}{action} #{attempt.report_id}. {result.message}"

    async def check_my_reports(self) -> str:
        """Look up the resident's reports: status, and what happens next (promised date, worker, reason)."""
        async with db.pool.connection() as conn:
            rows = await (await conn.execute(
                """select r.id, r.title, r.address, r.status, r.created_at, r.rejection_reason,
                          r.assignee_worker_id, r.merged_into_id, r.reporter_count,
                          (select c.promised_date from calls c where c.report_id = r.id
                             and c.promised_date is not null order by c.id desc limit 1) as promised
                   from reports r join report_subscribers s on s.report_id = r.id
                   where s.citizen_id = %s order by r.created_at desc limit 5""", (self.citizen_id,))).fetchall()
            now = await clock.now()
        if not rows:
            return "The resident has no reports yet."
        return " ".join(_describe(r, now) for r in rows)


def _describe(r, now) -> str:
    days = (now - r["created_at"]).days
    when = "today" if days == 0 else "yesterday" if days == 1 else f"{days} days ago"
    where = f" at {r['address']}" if r["address"] else ""
    others = f", {r['reporter_count']} residents reported it" if r["reporter_count"] > 1 else ""
    text = f"Report {r['id']}, {r['title']}{where}, filed {when}{others}: "
    status = r["status"]
    if r["merged_into_id"]:
        return text + f"same issue as report {r['merged_into_id']}, follow that one."
    if status == "rejected":
        return text + f"the city could not take it: {r['rejection_reason'] or 'no reason given'}."
    if status == "verified":
        return text + "fixed and confirmed."
    if status == "resolved":
        return text + "the city says it is fixed; waiting for a resident to confirm with a photo."
    if r["assignee_worker_id"]:
        return text + "a city worker is on it."
    if status == "in_progress" and r["promised"]:
        return text + f"in progress, the department promised a fix by {r['promised']:%A %-d %B}."
    if status == "in_progress":
        return text + "in progress at the department."
    return text + "sent to the department, waiting for them to start."


def tools_for(call: CitizenCall) -> list:
    from livekit.agents import llm

    return [llm.function_tool(call.file_report), llm.function_tool(call.check_my_reports),
            llm.function_tool(call.end_call)]


async def converse(room: str, identity: str, citizen_id: str, lat: float, lng: float) -> None:
    async def start(lk_room, who, frames, ended):
        from livekit.plugins import mazed

        call = CitizenCall(citizen_id=citizen_id, lat=lat, lng=lng, frame=frames.jpeg, ended=ended,
                           receipt=receipts.get(room, citizen_id))
        percept = _session(mazed, INSTRUCTIONS, tools_for(call), who, greet=True)
        await percept.start(lk_room)
        return percept

    try:
        await host.run(room, expect_identity=identity, wait_for_human_s=60, start=start)
    finally:
        receipts.finish(room, citizen_id)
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
    receipts.begin(room, citizen_id)
    host.spawn(converse(room, identity, citizen_id, lat, lng))
    return {"room": room, "identity": identity, "token": token, "livekit_url": settings.livekit_url,
            "receipt_available": True}
