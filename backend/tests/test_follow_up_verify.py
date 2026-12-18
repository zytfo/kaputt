import uuid

from tests.helpers import force_status, new_report

CID = str(uuid.uuid4())
JPEG = b"\xff\xd8\xff" + b"1" * 100


async def advance(client, headers, days):
    r = await client.post("/api/admin/clock/advance", json={"days": days}, headers=headers)
    assert r.status_code == 200
    return r.json()


async def detail(client, rid):
    return (await client.get(f"/api/reports/{rid}")).json()


async def verify(client, rid, note=None, photo=JPEG):
    data = {"citizen_id": CID} | ({"note": note} if note else {})
    return await client.post(f"/api/reports/{rid}/verify", data=data,
                             files={"photo": ("after.jpg", photo, "image/jpeg")})


async def test_reminder_then_call(client, admin_headers):
    rid = await new_report("broken bin")  # waste: SLA 7 days
    ev = (await advance(client, admin_headers, 7))["events"]
    assert [e["type"] for e in ev] == ["reminder_sent"]
    ev = (await advance(client, admin_headers, 2))["events"]
    assert [e["type"] for e in ev] == ["call_started", "call_finished"]
    d = await detail(client, rid)
    assert d["status"] == "in_progress"
    assert d["calls"][0]["direction"] == "outbound" and d["calls"][0]["outcome"]


async def test_no_follow_up_before_sla(client, admin_headers):
    await new_report("broken bin")
    assert (await advance(client, admin_headers, 6))["events"] == []


async def test_road_sla_is_shorter(client, admin_headers):
    await new_report("pothole")  # road: SLA 2 days
    assert [e["type"] for e in (await advance(client, admin_headers, 2))["events"]] == ["reminder_sent"]


async def test_resolved_reports_are_not_chased(client, admin_headers):
    rid = await new_report("broken bin")
    await force_status(rid, "resolved")
    assert (await advance(client, admin_headers, 30))["events"] == []


async def test_verify_fixed(client):
    rid = await new_report("broken bin")
    await force_status(rid, "resolved")
    r = await verify(client, rid, note="new bin installed")
    assert r.status_code == 200
    body = r.json()
    assert body["fixed"] is True and body["report"]["status"] == "verified"
    assert body["report"]["photo_after_url"] == f"/uploads/{rid}-after.jpg"
    assert "verified" in [e["type"] for e in body["report"]["events"]]


async def test_verify_not_fixed(client):
    rid = await new_report("broken bin")
    await force_status(rid, "resolved")
    body = (await verify(client, rid, note="still broken")).json()
    assert body["fixed"] is False and body["report"]["status"] == "in_progress"
    assert body["report"]["events"][-1]["type"] == "verify_failed"


async def test_verify_wrong_status_409(client):
    rid = await new_report("broken bin")  # routed
    r = await verify(client, rid)
    assert r.status_code == 409 and r.json()["code"] == "invalid_transition"


async def test_verify_requires_image(client):
    rid = await new_report("broken bin")
    await force_status(rid, "resolved")
    r = await verify(client, rid, photo=b"not an image")
    assert r.status_code == 400 and r.json()["code"] == "not_an_image"


async def test_verify_never_approves_when_llm_is_down(client, monkeypatch):
    from app.adapters import llm

    class Down:
        async def complete_json(self, **_):
            raise llm.LlmUnavailable("down")

    rid = await new_report("broken bin")
    await force_status(rid, "resolved")
    monkeypatch.setattr(llm, "vision", lambda: Down())
    r = await verify(client, rid)
    assert r.status_code == 503 and r.json()["code"] == "llm_unavailable"
    assert (await detail(client, rid))["status"] == "resolved"
