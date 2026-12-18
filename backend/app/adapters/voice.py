"""Outbound calls. FakeVoice simulates a department call end to end; Mazed lands in phase 2."""

import uuid
from datetime import timedelta
from typing import Protocol

from .. import clock, db, events

CALL_FOLLOW_UP_DAYS = 3


class Voice(Protocol):
    async def start_outbound_call(self, to: str | None, report_id: int) -> str:
        """Start a follow-up call about a report; returns the call id."""
        ...


class FakeVoice:
    name = "fake"

    async def start_outbound_call(self, to: str | None, report_id: int) -> str:
        call_id = f"fake-{uuid.uuid4().hex[:8]}"
        async with db.pool.connection() as conn:
            r = await (await conn.execute(
                "select department, title, address, status from reports where id = %s", (report_id,))).fetchone()
            dept = (r["department"] or "").replace("MA", "MA ")
            await events.write(conn, report_id, "call_started", "agent",
                               f"Calling {dept} {'at ' + to if to else ''} about report {report_id}".replace("  ", " "),
                               {"call_id": call_id, "to": to})
            now = await clock.now()
            promised = (now + timedelta(days=CALL_FOLLOW_UP_DAYS)).date()
            outcome = f"Crew will come within {CALL_FOLLOW_UP_DAYS} days"
            transcript = (f"Agent: Good afternoon, I'm calling from Kaputt about report {report_id}: "
                          f"{(r['title'] or 'an issue').lower()} at {r['address']}.\n"
                          f"{dept}: Thanks, we have it. {outcome}.")
            await conn.execute(
                """insert into calls (report_id, direction, transcript, summary, outcome, promised_date,
                       external_call_id, created_at)
                   values (%s, 'outbound', %s, %s, %s, %s, %s, %s)""",
                (report_id, transcript, f"{dept} confirmed the report", outcome, promised, call_id, now))
            await conn.execute(
                """update reports set status = case when status = 'routed' then 'in_progress' else status end,
                       due_at = %s, reminders_sent = 0, updated_at = %s where id = %s""",
                (now + timedelta(days=CALL_FOLLOW_UP_DAYS), now, report_id))
            await events.write(conn, report_id, "call_finished", "agent",
                               f"{dept} says: {outcome.lower()}. Report is now in progress",
                               {"call_id": call_id, "outcome": outcome, "promised_date": promised.isoformat()})
        return call_id


def get_voice() -> Voice:
    return FakeVoice()
