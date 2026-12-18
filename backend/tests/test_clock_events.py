from datetime import UTC, datetime

from app import clock, events


async def test_clock_starts_at_real_time(client, admin_headers):
    r = (await client.get("/api/admin/clock", headers=admin_headers)).json()
    assert r["offset_days"] == 0
    assert abs((datetime.fromisoformat(r["now"]) - datetime.now(UTC)).total_seconds()) < 5


async def test_advance_moves_now(client, admin_headers):
    r = await client.post("/api/admin/clock/advance", json={"days": 7}, headers=admin_headers)
    assert r.status_code == 200
    body = r.json()
    assert body["clock"]["offset_days"] == 7
    assert (datetime.fromisoformat(body["clock"]["now"]) - datetime.now(UTC)).days >= 6
    assert body["events"] == []


async def test_advance_rejects_out_of_range(client, admin_headers):
    r = await client.post("/api/admin/clock/advance", json={"days": 0}, headers=admin_headers)
    assert r.status_code == 400 and r.json()["code"] == "invalid_input"


async def test_event_uses_virtual_time(conn):
    await clock.advance(3)
    e = await events.write(conn, report_id=None, type="created", actor="agent", message="x")
    assert e.message == "x" and e.type == "created"
    assert (e.created_at - datetime.now(UTC)).days >= 2
