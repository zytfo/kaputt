"""One resident, one room, real filing logic, no external calls."""
import asyncio
import uuid
from types import SimpleNamespace

import pytest

from app.voice import citizen
from tests.test_contract import check

PATH = "/api/voice/sessions/{room}/receipt"


@pytest.fixture
def call_session(monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "mazed_api_key", "test")
    monkeypatch.setattr(settings, "livekit_url", "wss://example.invalid")
    monkeypatch.setattr(settings, "livekit_api_key", "test")
    monkeypatch.setattr(settings, "livekit_api_secret", "s" * 40)
    monkeypatch.setattr(citizen, "_active", set())
    monkeypatch.setattr(citizen, "tools_for", lambda call: call)
    calls = []

    async def mock_start(room):
        pass

    async def run(room, *, start, expect_identity, **kw):
        await start(None, expect_identity, SimpleNamespace(jpeg=lambda: None), asyncio.Event())

    def session(_plugin, _prompt, call, *args, **kw):
        calls.append(call)
        return SimpleNamespace(start=mock_start)

    monkeypatch.setattr(citizen, "_session", session)
    monkeypatch.setattr(citizen.host, "run", run)
    tasks = []
    monkeypatch.setattr(citizen.host, "spawn", tasks.append)
    return tasks, calls


async def test_receipt_is_private_and_distinguishes_no_filing(client, call_session):
    tasks, _ = call_session
    cid = str(uuid.uuid4())
    res = await client.post("/api/voice/sessions", json={"citizen_id": cid, "lat": 48.21, "lng": 16.37})
    room = check("POST", "/api/voice/sessions", res, 201)
    path = PATH.format(room=room["room"])
    await tasks.pop()
    assert room["receipt_available"] is True
    check("GET", PATH, await client.get(path, params={"citizen_id": str(uuid.uuid4())}), 404)
    response = await client.get(path, params={"citizen_id": cid})
    assert "no-store" in response.headers["cache-control"]
    assert check("GET", PATH, response, 200) == {"ended": True, "attempts": []}


async def test_receipt_tracks_creation_merge_and_rejection(client, call_session, monkeypatch):
    tasks, _ = call_session
    cid = str(uuid.uuid4())
    res = await client.post("/api/voice/sessions", json={"citizen_id": cid, "lat": 48.21, "lng": 16.37})
    path = PATH.format(room=res.json()["room"])

    async def receipt():
        return check("GET", PATH, await client.get(path, params={"citizen_id": cid}), 200)

    async def run(room, *, start, expect_identity, **kw):
        await start(None, expect_identity, SimpleNamespace(jpeg=lambda: None), asyncio.Event())
        call = call_session[1][0]
        assert await receipt() == {"ended": False, "attempts": []}
        spoken = await call.file_report("open manhole cover")
        first = (await receipt())["attempts"][0]
        assert first["outcome"] == "created" and first["emergency"]["phone"] == "112"
        assert str(first["report_id"]) in spoken
        await call.file_report("open manhole cover")
        await call.file_report("my cat")
        await call.end_call()

    monkeypatch.setattr(citizen.host, "run", run)
    await tasks.pop()
    result = await receipt()
    assert result["ended"]
    created, merged, declined = result["attempts"]
    assert merged["outcome"] == "merged" and merged["report_id"] == created["report_id"]
    assert declined["outcome"] == "not_an_issue" and declined["report_id"] is None


async def test_interrupted_filing_stays_unconfirmed(monkeypatch):
    from app.models import VoiceReceipt

    started = asyncio.Event()

    async def stalled(_intake):
        started.set()
        await asyncio.Event().wait()

    monkeypatch.setattr(citizen, "create_report", stalled)
    receipt = VoiceReceipt()
    call = citizen.CitizenCall(str(uuid.uuid4()), 48.21, 16.37, lambda: None, receipt=receipt)
    task = asyncio.create_task(call.file_report("broken bench"))
    await started.wait()
    assert receipt.attempts[0].outcome == "filing"
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert receipt.attempts[0].outcome == "unknown"
    assert receipt.attempts[0].report_id is None
