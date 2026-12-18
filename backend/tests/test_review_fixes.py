"""Regression tests for the final whole-branch review and security review findings."""

import asyncio
import io
import uuid

import pytest

from app import db
from app.adapters import llm
from app.adapters.llm.fake import FakeProvider
from tests.helpers import force_status, new_report

JPEG_HEADER = b"\xff\xd8\xff"


class SlowFake(FakeProvider):
    """Fake answers, but each call takes a while, like a real model."""

    async def complete_json(self, **kw):
        await asyncio.sleep(0.3)
        return await super().complete_json(**kw)

    async def complete_text(self, **kw):
        await asyncio.sleep(0.3)
        return await super().complete_text(**kw)


@pytest.fixture
def slow_llm(monkeypatch):
    router = llm.LlmRouter(["fake"], {"fake": SlowFake()})
    monkeypatch.setattr(llm, "vision", lambda: router)
    monkeypatch.setattr(llm, "text", lambda: router)


# C1 + I1: concurrent submissions must not exhaust the pool or leave half-made reports
async def test_many_concurrent_submissions(client, slow_llm):
    async def submit(i):
        return await client.post("/api/reports", data={
            "citizen_id": str(uuid.uuid4()), "lat": str(48.10 + i * 0.01), "lng": "16.30",
            "text": "broken bin"})

    results = await asyncio.wait_for(asyncio.gather(*(submit(i) for i in range(8))), 20)
    assert [r.status_code for r in results] == [201] * 8
    async with db.pool.connection() as conn:
        stuck = await (await conn.execute("select count(*) as n from reports where status = 'new'")).fetchone()
    assert stuck["n"] == 0


async def test_failure_after_insert_leaves_no_report(app, monkeypatch):
    from app import storage

    def boom(*_):
        raise OSError("disk full")

    monkeypatch.setattr(storage, "save", boom)
    from app.agent import pipeline

    with pytest.raises(OSError):
        await pipeline.create_report(pipeline.ReportIntake(
            citizen_id=str(uuid.uuid4()), lat=48.2, lng=16.3, text="broken bin", photo=JPEG_HEADER + b"z" * 50))
    async with db.pool.connection() as conn:
        n = (await (await conn.execute("select count(*) as n from reports")).fetchone())["n"]
    assert n == 0


# I2: two identical submissions at the same time merge
async def test_simultaneous_duplicates_merge(client, slow_llm):
    loc = {"lat": "48.2167", "lng": "16.3958", "text": "broken bin"}
    a, b = await asyncio.gather(
        client.post("/api/reports", data={"citizen_id": str(uuid.uuid4()), **loc}),
        client.post("/api/reports", data={"citizen_id": str(uuid.uuid4()), **loc}))
    assert sorted([a.json()["outcome"], b.json()["outcome"]]) == ["created", "merged"]


# I3: a failed verification re-arms the follow-up
async def test_not_fixed_is_chased_again(client, admin_headers):
    rid = await new_report("broken bin")
    await client.post(f"/api/admin/reports/{rid}/status", json={"status": "resolved"}, headers=admin_headers)
    await client.post(f"/api/reports/{rid}/verify", data={"citizen_id": str(uuid.uuid4()), "note": "still broken"},
                      files={"photo": ("a.jpg", JPEG_HEADER + b"x" * 50, "image/jpeg")})
    ev = (await client.post("/api/admin/clock/advance", json={"days": 14}, headers=admin_headers)).json()["events"]
    assert "reminder_sent" in [e["type"] for e in ev]


# I4: one "+7 days" click on a short-SLA report reaches the call
async def test_one_advance_reaches_the_call(client, admin_headers):
    await new_report("pothole")  # road: SLA 2 days, reminder +2 -> call due at day 4
    ev = (await client.post("/api/admin/clock/advance", json={"days": 7}, headers=admin_headers)).json()["events"]
    assert [e["type"] for e in ev] == ["reminder_sent", "call_started", "call_finished"]


# I5: a new report of a resolved issue is filed, not silently merged
async def test_report_on_resolved_issue_is_new(app):
    rid = await new_report("broken bin")
    await force_status(rid, "resolved")
    assert await new_report("broken bin") != rid


# I6: a stalled SSE client does not break the feed for others
async def test_full_queue_does_not_block_others(app):
    from app.routes.events import broadcaster, event_stream

    stalled = broadcaster.subscribe()
    for _ in range(stalled.maxsize):
        stalled.put_nowait({})
    gen = event_stream(report_id=None, citizen_id=None)
    first = asyncio.create_task(asyncio.wait_for(gen.__anext__(), 5))
    await asyncio.sleep(0.2)
    await new_report("broken bin")
    assert (await first).startswith("event: report_event")
    assert stalled not in broadcaster.queues
    await gen.aclose()


async def test_citizen_stream_does_not_query_per_event(app, monkeypatch):
    import app.routes.events as ev

    me = str(uuid.uuid4())
    calls = {"n": 0}
    real = ev._subscribed_reports

    async def counting(cid):
        calls["n"] += 1
        return await real(cid)

    monkeypatch.setattr(ev, "_subscribed_reports", counting)
    mine = await new_report("broken bin", citizen_id=me)
    gen = ev.event_stream(report_id=None, citizen_id=me)
    got = asyncio.create_task(asyncio.wait_for(gen.__anext__(), 5))
    await asyncio.sleep(0.2)
    from app import events

    async with db.pool.connection() as conn:
        for _ in range(5):
            await events.write(conn, mine, "reminder_sent", "agent", "x")
    assert (await got).startswith("event: report_event")
    assert calls["n"] == 1
    await gen.aclose()


# I7: big photos are shrunk before they reach the model
def test_large_image_is_downscaled_for_llm():
    from PIL import Image

    from app.images import MAX_LLM_BYTES, for_llm

    buf = io.BytesIO()
    Image.effect_noise((4000, 3000), 100).convert("RGB").save(buf, "PNG")
    big = buf.getvalue()
    assert len(big) > MAX_LLM_BYTES
    small = for_llm(big)
    assert len(small) <= MAX_LLM_BYTES and small.startswith(JPEG_HEADER)
    assert max(Image.open(io.BytesIO(small)).size) <= 1568


def test_small_image_is_untouched():
    from app.images import for_llm

    data = JPEG_HEADER + b"y" * 100
    assert for_llm(data) == data


# I8: a hanging provider is cut off and the next one is tried
async def test_hanging_provider_times_out(monkeypatch):
    class Hang:
        async def complete_text(self, **_):
            await asyncio.sleep(60)

    monkeypatch.setattr(llm, "CALL_TIMEOUT_S", 0.2)
    router = llm.LlmRouter(["hang", "fake"], {"hang": Hang(), "fake": FakeProvider()})
    assert await asyncio.wait_for(router.complete_text(system="s", user="u"), 3)


# I10: unexpected errors keep the error shape
async def test_unknown_api_path_is_json_404(client):
    r = await client.get("/api/does-not-exist")
    assert r.status_code == 404 and r.json()["code"] == "not_found"


async def test_unhandled_error_has_error_shape(app, monkeypatch):
    import httpx

    from app import repo

    async def boom(*_, **__):
        raise RuntimeError("kaboom")

    monkeypatch.setattr(repo, "list_for_citizen", boom)
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://t") as c:
        r = await c.get("/api/reports", params={"citizen_id": str(uuid.uuid4())})
    assert r.status_code == 500 and r.json() == {"detail": "internal error", "code": "internal_error"}


# Security review: verification
async def test_failed_verify_does_not_store_after_photo(client):
    rid = await new_report("broken bin")
    await force_status(rid, "resolved")
    body = (await client.post(f"/api/reports/{rid}/verify", data={"citizen_id": str(uuid.uuid4()),
                                                                    "note": "still broken"},
                              files={"photo": ("a.jpg", JPEG_HEADER + b"x" * 50, "image/jpeg")})).json()
    assert body["fixed"] is False and body["report"]["photo_after_url"] is None


async def test_public_events_carry_no_citizen_id_or_phone(client, admin_headers):
    cid = str(uuid.uuid4())
    rid = await new_report("pothole")
    await client.patch("/api/admin/departments/MA28", json={"phone": "+436609999999"}, headers=admin_headers)
    await client.post("/api/admin/clock/advance", json={"days": 7}, headers=admin_headers)
    await client.post(f"/api/admin/reports/{rid}/status", json={"status": "resolved"}, headers=admin_headers)
    await client.post(f"/api/reports/{rid}/verify", data={"citizen_id": cid, "note": "fixed"},
                      files={"photo": ("a.jpg", JPEG_HEADER + b"x" * 50, "image/jpeg")})
    detail = (await client.get(f"/api/reports/{rid}")).text
    assert cid not in detail and "+436609999999" not in detail


def test_verify_prompt_marks_note_untrusted():
    from app.agent import prompts

    assert "untrusted" in prompts.VERIFY and "<resident_text>" in prompts.VERIFY


# Security review: decompression bomb
def _bomb_png() -> bytes:
    from PIL import Image

    buf = io.BytesIO()
    Image.new("1", (12000, 12000)).save(buf, "PNG")  # 144 MP, tiny on disk
    return buf.getvalue()


async def test_pixel_bomb_is_rejected_at_upload(client):
    r = await client.post("/api/reports", data={"citizen_id": str(uuid.uuid4()), "lat": "48.2", "lng": "16.3"},
                          files={"photo": ("bomb.png", _bomb_png(), "image/png")})
    assert r.status_code == 400 and r.json()["code"] == "image_too_large"


def test_for_llm_never_decodes_a_bomb():
    from app.images import ImageRejected, for_llm

    with pytest.raises(ImageRejected):
        for_llm(_bomb_png() + b"\0" * 4_000_000)  # over the byte threshold, so it would be decoded
