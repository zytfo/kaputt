import pytest

from tests.helpers import force_status, new_report


async def set_status(client, headers, rid, status, reason=None):
    body = {"status": status} | ({"reason": reason} if reason else {})
    return await client.post(f"/api/admin/reports/{rid}/status", json=body, headers=headers)


@pytest.mark.parametrize("frm,to,ok", [
    ("routed", "in_progress", True), ("routed", "resolved", True), ("routed", "rejected", True),
    ("in_progress", "resolved", True), ("verified", "in_progress", False), ("rejected", "resolved", False),
])
async def test_transitions(client, admin_headers, frm, to, ok):
    rid = await new_report()
    await force_status(rid, frm)
    r = await set_status(client, admin_headers, rid, to, reason="private property")
    if ok:
        assert r.status_code == 200 and r.json()["status"] == to
        last = r.json()["events"][-1]
        assert last["type"] in ("status_changed", "verify_requested", "rejected")
    else:
        assert r.status_code == 409 and r.json()["code"] == "invalid_transition"


async def test_resolved_asks_for_after_photo(client, admin_headers):
    rid = await new_report()
    r = await set_status(client, admin_headers, rid, "resolved")
    types = [e["type"] for e in r.json()["events"]]
    assert types[-2:] == ["status_changed", "verify_requested"]


async def test_reject_requires_reason(client, admin_headers):
    rid = await new_report()
    r = await set_status(client, admin_headers, rid, "rejected")
    assert r.status_code == 400 and r.json()["code"] == "missing_reason"


async def test_reject_stores_reason_and_explains(client, admin_headers):
    rid = await new_report()
    r = (await set_status(client, admin_headers, rid, "rejected", reason="Private property")).json()
    assert r["rejection_reason"] == "Private property"
    assert r["events"][-1]["type"] == "rejected" and r["events"][-1]["message"]


async def test_status_unknown_report_404(client, admin_headers):
    r = await set_status(client, admin_headers, 999999, "resolved")
    assert r.status_code == 404


async def test_queue_filters_and_sorts_by_priority(client, admin_headers):
    low = await new_report("broken bin", lat=48.20)
    high = await new_report("broken bin", lat=48.21)
    await new_report("broken bin", lat=48.21)  # duplicate of `high`: priority +1
    await new_report("pothole", lat=48.22)     # MA28
    q = (await client.get("/api/admin/reports", params={"department": "MA48"}, headers=admin_headers)).json()
    assert [r["id"] for r in q] == [high, low]
    routed = (await client.get("/api/admin/reports", params={"status": "verified"}, headers=admin_headers)).json()
    assert routed == []


async def test_manual_route(client, admin_headers):
    rid = await new_report("something odd")  # category other -> OPERATOR
    r = await client.post(f"/api/admin/reports/{rid}/route", json={"department": "MA42"}, headers=admin_headers)
    assert r.status_code == 200 and r.json()["department"] == "MA42"


async def test_departments_and_phone(client, admin_headers):
    await new_report()
    deps = {d["code"]: d for d in (await client.get("/api/admin/departments", headers=admin_headers)).json()}
    assert deps["MA48"]["open_count"] == 1 and deps["MA28"]["open_count"] == 0
    r = await client.patch("/api/admin/departments/MA48", json={"phone": "+436601111111"}, headers=admin_headers)
    assert r.json()["phone"] == "+436601111111"


async def test_recent_events_newest_first(client, admin_headers):
    await new_report()
    ev = (await client.get("/api/admin/events", params={"limit": 2}, headers=admin_headers)).json()
    assert len(ev) == 2 and ev[0]["id"] > ev[1]["id"]


async def test_stats_counts(client, admin_headers):
    rid = await new_report()
    await new_report()  # duplicate
    await set_status(client, admin_headers, rid, "resolved")
    s = (await client.get("/api/admin/stats", headers=admin_headers)).json()
    assert s["totals"]["reports"] == 1 and s["totals"]["duplicates_merged"] == 1
    ma48 = next(d for d in s["departments"] if d["department"] == "MA48")
    assert ma48["resolved"] == 1 and ma48["avg_days_to_resolve"] is not None


async def test_reset_forbidden_without_demo_mode(client, admin_headers, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "demo_mode", False)
    r = await client.post("/api/admin/reset", headers=admin_headers)
    assert r.status_code == 403 and r.json()["code"] == "demo_mode_off"


async def test_reset_reseeds(client, admin_headers):
    await new_report()
    assert (await client.post("/api/admin/reset", headers=admin_headers)).status_code == 204
    reports = (await client.get("/api/admin/reports", headers=admin_headers)).json()
    assert len(reports) >= 20
    assert (await client.get("/api/admin/clock", headers=admin_headers)).json()["offset_days"] == 0


async def test_switch_provider(client, admin_headers):
    r = await client.patch("/api/admin/providers", json={"llm_text": "fake"}, headers=admin_headers)
    assert r.status_code == 200 and r.json()["llm_text"]["active"] == "fake"


async def test_unknown_provider_400(client, admin_headers):
    r = await client.patch("/api/admin/providers", json={"llm_text": "gpt-9"}, headers=admin_headers)
    assert r.status_code == 400 and r.json()["code"] == "unknown_provider"


async def test_health_does_not_disclose_providers(client):
    # only capability flags, never provider names
    assert set((await client.get("/api/health")).json()) == {"ok", "report_preview", "version"}


async def test_health_names_the_deployed_commit(client, monkeypatch):
    """The deploy waits for this to equal the commit it built, so a stale container is caught."""
    from app.config import settings

    monkeypatch.setattr(settings, "git_sha", "e391f89abc")
    assert (await client.get("/api/health")).json()["version"] == "e391f89abc"


async def test_providers_visible_to_admin(client, admin_headers):
    body = (await client.get("/api/admin/providers", headers=admin_headers)).json()
    assert body["llm_vision"]["active"] == "fake"
