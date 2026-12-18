"""Operator merge: two reports turned out to be the same issue (e.g. the model gave them
different categories). The duplicate closes and points at the kept report; its residents
follow the kept report from now on."""

from .. import clock, db, events, repo
from ..errors import ApiError
from .pipeline import MAX_PRIORITY

CLOSED = ("resolved", "verified", "rejected")


async def merge(dup_id: int, keep_id: int):
    if dup_id == keep_id:
        raise ApiError(400, "invalid_input", "a report cannot be merged into itself")
    async with db.pool.connection() as conn:
        async with conn.transaction():
            rows = {r["id"]: r for r in await (await conn.execute(
                # lock both, in id order, so two opposite merges cannot deadlock
                """select id, status, assignee_worker_id, priority from reports
                   where id = any(%s) order by id for update""", ([dup_id, keep_id],))).fetchall()}
            for rid in (dup_id, keep_id):
                if rid not in rows:
                    raise ApiError(404, "not_found", f"report {rid} not found")
            dup, keep = rows[dup_id], rows[keep_id]
            if dup["status"] in CLOSED or keep["status"] in CLOSED:
                raise ApiError(409, "not_mergeable", "only open reports can be merged")
            if dup["assignee_worker_id"]:
                raise ApiError(409, "not_mergeable", "a worker holds this report; merge the other one into it")

            added = (await conn.execute(
                """insert into report_subscribers (report_id, citizen_id, phone, wallet)
                   select %s, citizen_id, phone, wallet from report_subscribers where report_id = %s
                   on conflict do nothing""", (keep_id, dup_id))).rowcount
            now = await clock.now()
            row = await (await conn.execute(
                """update reports set
                       reporter_count = (select count(*) from report_subscribers where report_id = %(keep)s),
                       priority = least(greatest(priority, %(dup_priority)s) + %(added)s, %(max)s),
                       updated_at = %(now)s
                   where id = %(keep)s returning reporter_count""",
                {"keep": keep_id, "dup_priority": dup["priority"], "added": added, "max": MAX_PRIORITY,
                 "now": now})).fetchone()
            reason = f"Same issue as report #{keep_id}; follow it there"
            await conn.execute(
                """update reports set status = 'rejected', rejection_reason = %s, merged_into_id = %s,
                       due_at = null, updated_at = %s where id = %s""", (reason, keep_id, now, dup_id))
            await events.write(conn, dup_id, "status_changed", "operator",
                               f"Operator merged this report into #{keep_id} as the same issue",
                               {"from": dup["status"], "to": "rejected", "merged_into": keep_id})
            n = row["reporter_count"]
            await events.write(conn, keep_id, "duplicate_merged", "operator",
                               f"Operator merged report #{dup_id} into this one; {n} residents now",
                               {"reporter_count": n, "merged_from": dup_id})
        return await repo.get_detail(conn, keep_id)
