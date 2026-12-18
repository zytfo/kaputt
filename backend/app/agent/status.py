"""Report status transitions. All status changes go through `change()`."""

from psycopg import AsyncConnection

from .. import clock, events
from ..adapters import llm
from ..errors import ApiError
from . import prompts

ALLOWED = {
    "new": {"routed"},
    "routed": {"in_progress", "resolved", "rejected"},
    "in_progress": {"resolved", "rejected", "verified"},
    "resolved": {"verified", "in_progress"},
    "verified": set(),
    "rejected": set(),
}
LABEL = {"in_progress": "in progress", "resolved": "resolved", "verified": "verified",
         "rejected": "rejected", "routed": "routed"}


class InvalidTransition(ApiError):
    def __init__(self, frm: str, to: str):
        super().__init__(409, "invalid_transition", f"cannot move from {frm} to {to}")


async def _explain_rejection(reason: str) -> str:
    try:
        return await llm.text().complete_text(system=prompts.EXPLAIN_REJECTION,
                                              user=f"Department's reason: {reason}")
    except llm.LlmUnavailable:
        return f"The department could not take this report: {reason}"


async def change(conn: AsyncConnection, report_id: int, new: str, actor: str,
                 reason: str | None = None) -> None:
    row = await (await conn.execute(
        "select status from reports where id = %s for update", (report_id,))).fetchone()
    if not row:
        raise ApiError(404, "not_found", f"report {report_id} not found")
    old = row["status"]
    if new not in ALLOWED.get(old, set()):
        raise InvalidTransition(old, new)
    if new == "rejected" and not (reason and reason.strip()):
        raise ApiError(400, "missing_reason", "reason is required to reject a report")

    now = await clock.now()
    await conn.execute(
        """update reports set status = %s, updated_at = %s,
               rejection_reason = coalesce(%s, rejection_reason),
               due_at = case when %s in ('resolved', 'verified', 'rejected') then null else due_at end
           where id = %s""",
        (new, now, reason if new == "rejected" else None, new, report_id))
    who = {"department": "Department", "agent": "Agent", "citizen": "Resident", "operator": "Operator"}[actor]
    await events.write(conn, report_id, "status_changed", actor, f"{who} marked the report {LABEL[new]}",
                       {"from": old, "to": new, "reason": reason})
    if new == "resolved":
        await events.write(conn, report_id, "verify_requested", "agent",
                           "Asked residents for an 'after' photo to confirm the fix")
    elif new == "rejected":
        await events.write(conn, report_id, "rejected", "agent", await _explain_rejection(reason or ""),
                           {"reason": reason})
