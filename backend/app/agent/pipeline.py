"""The agent's main flow: a citizen report goes in, a routed (or merged) report comes out."""

import logging
from dataclasses import dataclass

from .. import clock, db, events, repo, storage
from ..adapters import llm
from ..errors import ApiError
from ..images import detect_image_type
from ..models import Classification, Emergency, SubmitResult
from . import dedupe, geocode, prompts
from .route import DEPARTMENT_LABEL, department_for, sla

log = logging.getLogger(__name__)
MAX_PRIORITY = 10  # anonymous duplicates can raise priority only this far
EMERGENCY = Emergency(
    message="This looks dangerous. If anyone is at risk, call emergency services now.", phone="112")


@dataclass
class ReportIntake:
    citizen_id: str
    lat: float
    lng: float
    photo: bytes | None = None
    text: str | None = None
    phone: str | None = None
    wallet: str | None = None
    language: str = "en"
    source: str = "app"
    address: str | None = None  # known already (voice); otherwise reverse-geocoded


def resident_text(text: str | None) -> str:
    """Wrap untrusted resident text in delimiters the prompt tells the model to treat as data."""
    clean = (text or "(none)").replace("<", "&lt;").replace(">", "&gt;")  # no tag can be rebuilt
    return f"<resident_text>{clean}</resident_text>"


async def _classify(intake: ReportIntake) -> tuple[Classification, str | None]:
    try:
        c = await llm.vision().complete_json(
            system=prompts.CLASSIFY,
            user=resident_text(intake.text),
            images=[intake.photo] if intake.photo else [],
            schema=Classification,
        )
        return c, None
    except llm.LlmUnavailable as e:
        fallback = Classification(is_valid_issue=True, category="other", severity="medium",
                                  title="Unclassified issue",
                                  description_ai=(intake.text or "Photo report (not classified)")[:400],
                                  is_dangerous=False)
        return fallback, str(e)


async def _address(intake: ReportIntake) -> str:
    if intake.address:
        return intake.address
    try:
        return await geocode.reverse(intake.lat, intake.lng)
    except Exception as e:
        log.warning("reverse geocoding failed: %s", e)
        return geocode.fallback_address(intake.lat, intake.lng)


async def _draft_letter(c: Classification, address: str, reported_at, reporters: int) -> str:
    try:
        return await llm.text().complete_text(
            system=prompts.DRAFT_LETTER.replace("{n}", str(reporters)),
            user=(f"Problem: {c.title}. {c.description_ai}\nAddress: {address}\n"
                  f"Reported on: {reported_at:%d.%m.%Y}\nResidents who reported it: {reporters}"),
        )
    except llm.LlmUnavailable:
        return (f"Sehr geehrte Damen und Herren,\n\nan der Adresse {address} besteht folgendes Problem: "
                f"{c.title}. Wir bitten um Behebung.\n\nMit freundlichen Grüßen\nKaputt")


async def _subscribe(conn, report_id: int, intake: ReportIntake) -> bool:
    """Add the citizen to a report. Returns False if they were already subscribed."""
    cur = await conn.execute(
        """insert into report_subscribers (report_id, citizen_id, phone, wallet)
           values (%s, %s, %s, %s) on conflict do nothing""",
        (report_id, intake.citizen_id, intake.phone, intake.wallet))
    return cur.rowcount == 1


async def _merge(conn, dup_id: int, intake: ReportIntake, now) -> str:
    if not await _subscribe(conn, dup_id, intake):
        return "You already reported this. We'll keep you posted."
    row = await (await conn.execute(
        """update reports set reporter_count = reporter_count + 1,
           priority = least(priority + 1, %s), updated_at = %s
           where id = %s returning reporter_count""", (MAX_PRIORITY, now, dup_id))).fetchone()
    n = row["reporter_count"]
    await events.write(conn, dup_id, "duplicate_merged", "agent",
                       f"Same issue reported again nearby; {n} residents now, priority raised",
                       {"reporter_count": n})
    return f"{n} people already reported this. We added your voice."


async def create_report(intake: ReportIntake) -> SubmitResult:
    """Slow work (LLM, geocoding) runs without holding a DB connection; writes are one transaction."""
    if not intake.photo and not (intake.text and intake.text.strip()):
        raise ApiError(400, "missing_input", "photo or text is required")

    c, llm_error = await _classify(intake)
    if not c.is_valid_issue:
        return SubmitResult(outcome="not_an_issue", report=None,
                            message="We couldn't see a city problem in this photo. Please take another one.")
    if c.is_dangerous:
        c.severity = "urgent"
    emergency = EMERGENCY if c.is_dangerous else None
    address = await _address(intake)
    now = await clock.now()

    async with db.pool.connection() as conn:
        dup_id = await dedupe.find_duplicate(conn, c.category, intake.lat, intake.lng, now)
    letter = None if dup_id is not None else await _draft_letter(c, address, now, 1)

    async with db.pool.connection() as conn:
        async with conn.transaction():
            # Serialise filing per category so two identical reports seconds apart merge.
            await conn.execute("select pg_advisory_xact_lock(hashtext(%s))", (c.category,))
            dup_id = await dedupe.find_duplicate(conn, c.category, intake.lat, intake.lng, now)
            if dup_id is not None:
                message = await _merge(conn, dup_id, intake, now)
                rid, outcome = dup_id, "merged"
            else:
                rid = await _file(conn, intake, c, llm_error, address, letter, now)
                department = department_for(c.category)
                outcome, message = "created", f"Sent to {DEPARTMENT_LABEL[department]}."
        return SubmitResult(outcome=outcome, message=message, emergency=emergency,
                            report=await repo.get_detail(conn, rid))


async def _file(conn, intake: ReportIntake, c: Classification, llm_error: str | None, address: str,
                letter: str | None, now) -> int:
    department = department_for(c.category)
    if letter is None:  # a duplicate vanished between the two checks
        letter = await _draft_letter(c, address, now, 1)
    row = await (await conn.execute(
        """insert into reports (status, category, department, severity, location, address,
               description_raw, description_ai, title, source, created_at, updated_at, letter_de, due_at)
           values ('routed', %s, %s, %s, ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography, %s,
               %s, %s, %s, %s, %s, %s, %s, %s) returning id""",
        (c.category, department, c.severity, intake.lng, intake.lat, address, intake.text,
         c.description_ai, c.title, intake.source, now, now, letter,
         now + sla(c.category, c.severity)))).fetchone()
    rid = row["id"]
    await _subscribe(conn, rid, intake)
    if intake.photo:
        ext = {"image/png": "png", "image/webp": "webp"}.get(detect_image_type(intake.photo) or "", "jpg")
        url = storage.save(intake.photo, f"{rid}-before.{ext}")
        await conn.execute("update reports set photo_before_url = %s where id = %s", (url, rid))

    await events.write(conn, rid, "created", "citizen",
                       "Report received" + (" by phone" if intake.source == "voice" else ""))
    if llm_error:
        await events.write(conn, rid, "error", "agent",
                           "Could not classify automatically; sent to the operator", {"error": llm_error})
    await events.write(conn, rid, "classified", "agent",
                       f"Classified as {c.category} ({c.title.lower()}), severity {c.severity}",
                       {"category": c.category, "severity": c.severity})
    await events.write(conn, rid, "routed", "agent", f"Routed to {DEPARTMENT_LABEL[department]}",
                       {"department": department})
    await events.write(conn, rid, "submitted", "agent",
                       f"Formal letter sent to {department.replace('MA', 'MA ') if department != 'OPERATOR' else 'the operator'}")
    return rid
