"""Chase departments that do not react: a reminder first, then a phone call."""

import asyncio
import logging
from datetime import timedelta

from .. import clock, db, events
from ..adapters.voice import get_voice
from ..models import ReportEvent
from .route import REMINDER_AFTER_DAYS

log = logging.getLogger(__name__)
CLAIM_TTL = timedelta(days=2)  # a claimed job with no proof by then goes back to the pool
MAX_PASSES = 3  # one "+N days" can take a report through reminder and call
RETRY_FAILED_CALL = timedelta(hours=6)
_lock = asyncio.Lock()  # the scheduler and "+N days" must not chase the same report twice


async def run_follow_ups() -> list[ReportEvent]:
    """Act on every open report whose due_at has passed; returns the events written."""
    async with _lock:
        now = await clock.now()
        async with db.pool.connection() as conn:
            start = (await (await conn.execute(
                "select coalesce(max(id), 0) as id from report_events")).fetchone())["id"]
            await _release_stale_claims(conn, now)
            for _ in range(MAX_PASSES):
                due = await (await conn.execute(
                    """select r.id, r.reminders_sent, r.department, r.due_at, d.phone from reports r
                       left join departments d on d.code = r.department
                       where r.status in ('routed', 'in_progress') and r.due_at <= %s and r.assignee_worker_id is null
                       order by r.due_at""", (now,))).fetchall()
                if not due:
                    break
                for r in due:
                    await _follow_up(conn, r, now)
            rows = await (await conn.execute(
                "select * from report_events where id > %s order by id", (start,))).fetchall()
        return [ReportEvent(**e) for e in rows]


async def _release_stale_claims(conn, now) -> None:
    rows = await (await conn.execute(
        """update reports set status = 'routed', assignee_worker_id = null, claimed_at = null,
               due_at = %s, reminders_sent = 0, updated_at = %s
           where assignee_worker_id is not null and status = 'in_progress' and claimed_at <= %s
           returning id""", (now, now, now - CLAIM_TTL))).fetchall()
    for r in rows:
        await events.write(conn, r["id"], "status_changed", "agent",
                           "Nobody worked on it for 2 days; the job is open again",
                           {"from": "in_progress", "to": "routed"})


def _dept_name(code: str | None) -> str:
    return "the operator" if code in (None, "OPERATOR") else code.replace("MA", "MA ")


async def _follow_up(conn, r, now) -> None:
    if r["reminders_sent"] == 0:
        await events.write(conn, r["id"], "reminder_sent", "agent",
                           f"No reaction yet; polite reminder sent to {_dept_name(r['department'])}")
        # Counted from when it was due, so a big clock jump still reaches the call.
        await conn.execute("update reports set reminders_sent = 1, due_at = %s where id = %s",
                           (r["due_at"] + timedelta(days=REMINDER_AFTER_DAYS), r["id"]))
        return
    try:
        await get_voice().start_outbound_call(r["phone"], r["id"])
    except Exception as e:  # never let one failed call stop the loop
        log.warning("follow-up call for report %s failed: %s", r["id"], e)
        await events.write(conn, r["id"], "error", "agent", "Follow-up call failed; will retry later",
                           {"error": str(e)})
        await conn.execute("update reports set due_at = %s where id = %s", (now + RETRY_FAILED_CALL, r["id"]))


async def scheduler(interval_s: int = 60) -> None:
    while True:
        await asyncio.sleep(interval_s)
        try:
            await run_follow_ups()
        except Exception as e:
            log.warning("follow-up run failed: %s", e)
