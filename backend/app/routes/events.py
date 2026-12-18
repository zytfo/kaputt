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
from ..errors import ApiError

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
                        self.publish(json.loads(n.payload))
            except asyncio.CancelledError:
                raise
            except Exception as e:  # reconnect after a DB hiccup
                log.warning("event listener lost connection: %s", e)
                await asyncio.sleep(1)

    def publish(self, event: dict) -> None:
        for q in list(self.queues):
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:  # a stalled client: drop it, keep everyone else live
                self.queues.discard(q)
                log.warning("dropped a stalled event stream")

    def subscribe(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=1000)
        self.queues.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        self.queues.discard(q)


broadcaster = Broadcaster()


MAX_STREAMS = 200
SUBSCRIPTION_EVENTS = {"created", "duplicate_merged"}  # the only events that add subscribers


async def _subscribed_reports(citizen_id: str) -> set[int]:
    async with db.pool.connection() as conn:
        rows = await (await conn.execute(
            "select report_id from report_subscribers where citizen_id = %s", (citizen_id,))).fetchall()
    return {r["report_id"] for r in rows}


async def event_stream(report_id: int | None, citizen_id: str | None):
    q = broadcaster.subscribe()
    try:
        mine = await _subscribed_reports(citizen_id) if citizen_id else set()
        while True:
            if q not in broadcaster.queues:  # dropped as stalled
                return
            try:
                event = await asyncio.wait_for(q.get(), PING_SECONDS)
            except asyncio.TimeoutError:
                yield "event: ping\ndata: {}\n\n"
                continue
            rid = event.get("report_id")
            if report_id is not None and rid != report_id:
                continue
            if citizen_id is not None:
                if rid not in mine and event.get("type") in SUBSCRIPTION_EVENTS:
                    mine = await _subscribed_reports(citizen_id)
                if rid not in mine:
                    continue
            yield f"event: report_event\ndata: {json.dumps(event, default=str)}\n\n"
    finally:
        broadcaster.unsubscribe(q)


@router.get("/events/stream")
async def stream(report_id: int | None = None, citizen_id: UUID4 | None = None):
    if len(broadcaster.queues) >= MAX_STREAMS:
        raise ApiError(503, "too_many_streams", "too many live connections; try again shortly")
    return StreamingResponse(
        event_stream(report_id, str(citizen_id) if citizen_id else None),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
