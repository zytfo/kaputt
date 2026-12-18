import uuid

JPEG = b"\xff\xd8\xff" + b"2" * 100


async def test_full_demo_flow(client, admin_headers):
    a, b = str(uuid.uuid4()), str(uuid.uuid4())
    loc = {"lat": "48.2167", "lng": "16.3958"}

    # UC1: photo report
    r1 = (await client.post("/api/reports", data={"citizen_id": a, "text": "broken bin", **loc},
                            files={"photo": ("bin.jpg", JPEG, "image/jpeg")})).json()
    rid = r1["report"]["id"]
    assert r1["outcome"] == "created" and r1["report"]["department"] == "MA48"

    # UC2: duplicate
    r2 = (await client.post("/api/reports", data={"citizen_id": b, "text": "broken bin", **loc})).json()
    assert r2["outcome"] == "merged" and r2["report"]["id"] == rid

    # UC4: department silent -> reminder, then call
    await client.patch("/api/admin/departments/MA48", json={"phone": "+436601111111"}, headers=admin_headers)
    await client.post("/api/admin/clock/advance", json={"days": 7}, headers=admin_headers)
    await client.post("/api/admin/clock/advance", json={"days": 2}, headers=admin_headers)

    # UC5: resolved -> after photo -> verified
    await client.post(f"/api/admin/reports/{rid}/status", json={"status": "resolved"}, headers=admin_headers)
    v = (await client.post(f"/api/reports/{rid}/verify", data={"citizen_id": a, "note": "new bin"},
                           files={"photo": ("after.jpg", JPEG, "image/jpeg")})).json()
    assert v["fixed"] is True and v["report"]["status"] == "verified"

    types = [e["type"] for e in v["report"]["events"]]
    assert types == ["created", "classified", "routed", "submitted", "duplicate_merged", "reminder_sent",
                     "call_started", "call_finished", "status_changed", "verify_requested",
                     "status_changed", "verified"]
    assert v["report"]["calls"][0]["outcome"]
    mine = (await client.get("/api/reports", params={"citizen_id": b})).json()
    assert [r["status"] for r in mine] == ["verified"]
