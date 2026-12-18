"""The event log: every agent/citizen/department action is one report_events row."""

import json
from typing import Any

from psycopg import AsyncConnection

from . import clock
from .models import ReportEvent


async def write(
    conn: AsyncConnection,
    report_id: int | None,
    type: str,
    actor: str,
    message: str,
    payload: dict[str, Any] | None = None,
) -> ReportEvent:
    row = await (
        await conn.execute(
            """insert into report_events (report_id, type, actor, message, payload, created_at)
               values (%s, %s, %s, %s, %s, %s) returning *""",
            (report_id, type, actor, message, json.dumps(payload) if payload is not None else None,
             await clock.now()),
        )
    ).fetchone()
    return ReportEvent(**row)
