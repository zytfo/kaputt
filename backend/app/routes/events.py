"""Live feed: Postgres LISTEN/NOTIFY on report_events, fanned out to SSE clients."""

import asyncio
import json
import logging
from contextlib import suppress

import psycopg
from fastapi import APIRouter
from fastapi.responses import StreamingResponse
from pydantic import UUID4

from .. import db
from ..config import settings

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api")
PING_SECONDS = 15.0


class Broadcaster:
    """One LISTEN connection for the whole app; each SSE client gets its own queue."""

    def __init__(self) -> None:
        self.queues: set[asyncio.Queue] = set()
        self._task: asyncio.Task | None = None

    async def start(self) -> None:
        self._task = asyncio.create_task(self._listen())

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            with suppress(asyncio.CancelledError):
                await self._task

    async def _listen(self) -> None:
        while True:
            try:
                async with await psycopg.AsyncConnection.connect(settings.database_url, autocommit=True) as conn:
                    await conn.execute("listen report_events")
                    async for n in conn.notifies():
                        event = json.loads(n.payload)
                        for q in list(self.queues):
                            q.put_nowait(event)
            except asyncio.CancelledError:
                raise
            except Exception as e:  # reconnect after a DB hiccup
                log.warning("event listener lost connection: %s", e)
                await asyncio.sleep(1)

    def subscribe(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=1000)
        self.queues.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        self.queues.discard(q)


broadcaster = Broadcaster()


async def _is_subscribed(citizen_id: str, report_id: int | None) -> bool:
    if report_id is None:
        return False
    async with db.pool.connection() as conn:
        row = await (await conn.execute(
            "select 1 from report_subscribers where citizen_id = %s and report_id = %s",
            (citizen_id, report_id))).fetchone()
    return row is not None


async def event_stream(report_id: int | None, citizen_id: str | None):
    q = broadcaster.subscribe()
    try:
        while True:
            try:
                event = await asyncio.wait_for(q.get(), PING_SECONDS)
            except asyncio.TimeoutError:
                yield "event: ping\ndata: {}\n\n"
                continue
            if report_id is not None and event.get("report_id") != report_id:
                continue
            if citizen_id is not None and not await _is_subscribed(citizen_id, event.get("report_id")):
                continue
            yield f"event: report_event\ndata: {json.dumps(event, default=str)}\n\n"
    finally:
        broadcaster.unsubscribe(q)


@router.get("/events/stream")
async def stream(report_id: int | None = None, citizen_id: UUID4 | None = None):
    return StreamingResponse(
        event_stream(report_id, str(citizen_id) if citizen_id else None),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
