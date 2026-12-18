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
            dept = "the operator" if r["department"] in (None, "OPERATOR") else r["department"].replace("MA", "MA ")
            await events.write(conn, report_id, "call_started", "agent",
                               f"Calling {dept} about report {report_id}", {"call_id": call_id})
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


async def open_call(report_id: int) -> tuple[int, str]:
    """Create the call row and its LiveKit room; the department joins it from the admin app."""
    from ..voice import tokens

    room = f"call-{report_id}-{uuid.uuid4().hex[:8]}"
    async with db.pool.connection() as conn:
        now = await clock.now()
        async with conn.transaction():
            row = await (await conn.execute(
                """insert into calls (report_id, direction, external_call_id, created_at)
                   values (%s, 'outbound', %s, %s) returning id""", (report_id, room, now))).fetchone()
            r = await (await conn.execute(
                # no follow-up while the call is open; the call's result sets the next due date
                "update reports set due_at = null where id = %s returning department", (report_id,))).fetchone()
            dept = "the operator" if r["department"] in (None, "OPERATOR") else r["department"].replace("MA", "MA ")
            await events.write(conn, report_id, "call_started", "agent", f"Calling {dept} about report {report_id}",
                               {"call_id": row["id"], "room": room})
    return row["id"], room


class MazedVoice:
    """A live call: Percept-1 talks to whoever answers in the admin app's department phone."""

    name = "mazed"

    async def start_outbound_call(self, to: str | None, report_id: int) -> str:
        from ..voice import department, host

        call_id, room = await open_call(report_id)
        host.spawn(department.converse(report_id, call_id, room))
        return room


def get_voice() -> Voice:
    from .. import providers

    return MazedVoice() if providers.active("voice") == "mazed" else FakeVoice()
