import asyncio
import json
import uuid

from app.routes.events import broadcaster, event_stream
from tests.helpers import new_report


async def next_message(gen, timeout=5):
    return await asyncio.wait_for(gen.__anext__(), timeout)


async def test_stream_delivers_new_events(app):
    gen = event_stream(report_id=None, citizen_id=None)
    first = asyncio.create_task(next_message(gen))
    await asyncio.sleep(0.2)
    await new_report("broken bin")
    msg = await first
    assert msg.startswith("event: report_event\ndata: ")
    assert json.loads(msg.split("data: ", 1)[1])["type"] == "created"
    await gen.aclose()


async def test_stream_filters_by_citizen(app):
    me = str(uuid.uuid4())
    gen = event_stream(report_id=None, citizen_id=me)
    first = asyncio.create_task(next_message(gen))
    await asyncio.sleep(0.2)
    await new_report("pothole", lat=48.30, citizen_id=str(uuid.uuid4()))  # someone else
    await new_report("broken bin", citizen_id=me)
    event = json.loads((await first).split("data: ", 1)[1])
    detail_ids = {event["report_id"]}
    from app import db

    async with db.pool.connection() as conn:
        mine = await (await conn.execute(
            "select report_id from report_subscribers where citizen_id = %s", (me,))).fetchall()
    assert detail_ids <= {r["report_id"] for r in mine}
    await gen.aclose()


async def test_ping_when_idle(app, monkeypatch):
    import app.routes.events as ev

    monkeypatch.setattr(ev, "PING_SECONDS", 0.1)
    gen = event_stream(report_id=None, citizen_id=None)
    assert (await next_message(gen)).startswith("event: ping")
    await gen.aclose()


async def test_unsubscribes_on_close(app):
    before = len(broadcaster.queues)
    gen = event_stream(report_id=None, citizen_id=None)
    task = asyncio.create_task(next_message(gen, timeout=0.3))
    await asyncio.sleep(0.1)
    assert len(broadcaster.queues) == before + 1
    try:
        await task
    except (asyncio.TimeoutError, StopAsyncIteration):
        pass
    await gen.aclose()
    assert len(broadcaster.queues) == before
