"""Worker app: claim a job, send proof, the reporter confirms or returns it."""

import uuid

import pytest

from tests.helpers import force_status, new_report
from tests.test_contract import check

JPEG = b"\xff\xd8\xff" + b"w" * 100


def W(worker=None):
    return {"X-Worker-Id": worker or str(uuid.uuid4())}


async def claim(client, rid, w):
    return await client.post(f"/api/worker/reports/{rid}/claim", headers=w)


async def proof(client, rid, w, attempt=None, note=None):
    data = {"attempt_id": attempt or str(uuid.uuid4())}
    return await client.post(f"/api/worker/reports/{rid}/proof", headers=w, data=data,
                             files={"photo": ("after.jpg", JPEG, "image/jpeg")})


async def review(client, rid, citizen, proof_id, decision, note=None):
    body = {"citizen_id": citizen, "proof_id": proof_id, "decision": decision} | ({"note": note} if note else {})
    return await client.post(f"/api/reports/{rid}/review", json=body)


async def test_worker_id_is_required(client):
    assert (await client.get("/api/worker/reports")).status_code == 400
    assert (await client.get("/api/worker/reports", headers={"X-Worker-Id": "nope"})).status_code == 400


async def test_list_shows_available_jobs_without_reporter_data(client):
    cid = str(uuid.uuid4())
    rid = await new_report("broken bin", citizen_id=cid)
    await new_report("open manhole cover", lat=48.25)  # urgent: staff only
    jobs = check("GET", "/api/worker/reports", await client.get("/api/worker/reports", headers=W()), 200)
    assert [(j["id"], j["assignment"]) for j in jobs] == [(rid, "available")]
    assert cid not in str(jobs)


async def test_department_filter(client):
    await new_report("broken bin")
    road = await new_report("pothole", lat=48.22)
    jobs = (await client.get("/api/worker/reports", params={"department": "MA28"}, headers=W())).json()
    assert [j["id"] for j in jobs] == [road]


async def test_claim_is_exclusive_and_idempotent(client):
    rid = await new_report("broken bin")
    me, other = W(), W()
    job = check("POST", "/api/worker/reports/{report_id}/claim", await claim(client, rid, me), 200)
    assert job["assignment"] == "mine" and job["status"] == "in_progress"
    assert (await claim(client, rid, me)).status_code == 200
    r = await claim(client, rid, other)
    assert check("POST", "/api/worker/reports/{report_id}/claim", r, 409)["code"] == "already_claimed"
    mine = (await client.get("/api/worker/reports", headers=me)).json()
    theirs = (await client.get("/api/worker/reports", headers=other)).json()
    assert [j["assignment"] for j in mine] == ["mine"] and theirs == []


async def test_claim_wrong_status_and_unknown(client):
    rid = await new_report("broken bin")
    await force_status(rid, "verified")
    assert (await claim(client, rid, W())).json()["code"] == "invalid_transition"
    assert (await claim(client, 999999, W())).status_code == 404


async def test_claimed_jobs_are_not_chased(client, admin_headers):
    from app import db

    rid = await new_report("pothole")
    await claim(client, rid, W())
    async with db.pool.connection() as conn:  # overdue, as if the department had been silent for days
        await conn.execute("update reports set due_at = now() - interval '3 days' where id = %s", (rid,))
    ev = (await client.post("/api/admin/clock/advance", json={"days": 1}, headers=admin_headers)).json()["events"]
    assert [e for e in ev if e["report_id"] == rid] == []


async def test_proof_only_from_the_assignee_and_retry_safe(client):
    rid = await new_report("broken bin")
    me = W()
    await claim(client, rid, me)
    assert check("POST", "/api/worker/reports/{report_id}/proof", await proof(client, rid, W()), 403)["code"] == "not_assignee"
    attempt = str(uuid.uuid4())
    first = check("POST", "/api/worker/reports/{report_id}/proof", await proof(client, rid, me, attempt), 201)
    again = (await proof(client, rid, me, attempt)).json()
    assert first["status"] == "resolved" and first["proof"]["id"] == again["proof"]["id"]
    assert first["review"]["state"] == "pending" and first["proof"]["ai_check"]["fixed"] is True


async def test_reporter_confirms(client):
    cid = str(uuid.uuid4())
    rid = await new_report("broken bin", citizen_id=cid)
    me = W()
    await claim(client, rid, me)
    pid = (await proof(client, rid, me)).json()["proof"]["id"]
    d = check("POST", "/api/reports/{report_id}/review", await review(client, rid, cid, pid, "confirm"), 200)
    assert d["status"] == "verified" and d["proofs"][0]["review"] == "confirmed"
    assert d["photo_after_url"] == d["proofs"][0]["photo_url"] and d["assignee"] == "worker"
    assert "verified" in [e["type"] for e in d["events"]]


async def test_reporter_returns_and_worker_retries(client):
    cid = str(uuid.uuid4())
    rid = await new_report("broken bin", citizen_id=cid)
    me = W()
    await claim(client, rid, me)
    p1 = (await proof(client, rid, me)).json()["proof"]["id"]
    d = (await review(client, rid, cid, p1, "reopen", note="Lid is still cracked")).json()
    assert d["status"] == "in_progress" and d["events"][-1]["type"] == "review_returned"
    job = next(j for j in (await client.get("/api/worker/reports", headers=me)).json() if j["id"] == rid)
    assert job["review"] == {"state": "returned", "note": "Lid is still cracked"}
    p2 = (await proof(client, rid, me)).json()["proof"]["id"]
    assert check("POST", "/api/reports/{report_id}/review", await review(client, rid, cid, p1, "confirm"), 409)["code"] == "stale_review"
    d = (await review(client, rid, cid, p2, "confirm")).json()
    assert d["status"] == "verified" and len(d["proofs"]) == 2


async def test_only_reporters_review(client):
    rid = await new_report("broken bin")
    me = W()
    await claim(client, rid, me)
    pid = (await proof(client, rid, me)).json()["proof"]["id"]
    r = await review(client, rid, str(uuid.uuid4()), pid, "confirm")
    assert check("POST", "/api/reports/{report_id}/review", r, 403)["code"] == "not_a_reporter"


async def test_merged_reporter_can_review_first_decision_wins(client):
    a, b = str(uuid.uuid4()), str(uuid.uuid4())
    rid = await new_report("broken bin", citizen_id=a)
    await new_report("broken bin", citizen_id=b)  # merged into rid
    me = W()
    await claim(client, rid, me)
    pid = (await proof(client, rid, me)).json()["proof"]["id"]
    assert (await review(client, rid, b, pid, "confirm")).status_code == 200
    assert (await review(client, rid, a, pid, "reopen")).json()["code"] == "stale_review"


async def test_rejected_proof_stays_open_and_returns_to_the_worker(client, monkeypatch):
    from app.adapters import llm
    from app.models import VerifyJudgement

    class Scripted:
        def __init__(self):
            self.calls = 0

        async def complete_json(self, **_):
            self.calls += 1
            if self.calls == 1:
                return VerifyJudgement(fixed=False, reason="The AFTER photo shows drink cans, not the street lamp.")
            return VerifyJudgement(fixed=True, reason="Looks fixed.")

    cid = str(uuid.uuid4())
    rid = await new_report("flickering lamp", citizen_id=cid)
    me = W()
    await claim(client, rid, me)
    model = Scripted()
    monkeypatch.setattr(llm, "vision", lambda: model)
    job = check("POST", "/api/worker/reports/{report_id}/proof", await proof(client, rid, me), 201)
    assert job["status"] == "in_progress" and job["photo_after_url"] is None
    assert job["proof"]["ai_check"]["fixed"] is False
    assert job["review"] == {
        "state": "returned",
        "note": "The AFTER photo shows drink cans, not the street lamp.",
    }
    detail = (await client.get(f"/api/reports/{rid}")).json()
    assert detail["status"] == "in_progress" and detail["photo_after_url"] is None
    assert [e["type"] for e in detail["events"]].count("review_returned") == 1
    assert "verify_requested" not in [e["type"] for e in detail["events"]]
    assert (await review(client, rid, cid, job["proof"]["id"], "confirm")).json()["code"] == "stale_review"
    again = check("POST", "/api/worker/reports/{report_id}/proof", await proof(client, rid, me), 201)
    assert again["status"] == "resolved" and again["review"]["state"] == "pending"


async def test_proof_survives_llm_outage_without_ai_check(client, monkeypatch):
    from app.adapters import llm

    class Down:
        async def complete_json(self, **_):
            raise llm.LlmUnavailable("down")

    rid = await new_report("broken bin")
    me = W()
    await claim(client, rid, me)
    monkeypatch.setattr(llm, "vision", lambda: Down())
    r = await proof(client, rid, me)
    assert r.status_code == 201 and r.json()["proof"]["ai_check"] is None


async def test_citizen_verify_fallback_still_works(client):
    rid = await new_report("broken bin")
    await force_status(rid, "resolved")
    r = await client.post(f"/api/reports/{rid}/verify", data={"citizen_id": str(uuid.uuid4()), "note": "fixed"},
                          files={"photo": ("a.jpg", JPEG, "image/jpeg")})
    assert r.json()["report"]["status"] == "verified"


# Security review: a worker's job only closes through the reporter's review
async def test_citizen_verify_refused_on_a_worker_job(client):
    rid = await new_report("broken bin")
    me = W()
    await claim(client, rid, me)
    await proof(client, rid, me)
    r = await client.post(f"/api/reports/{rid}/verify", data={"citizen_id": str(uuid.uuid4()), "note": "fixed"},
                          files={"photo": ("a.jpg", JPEG, "image/jpeg")})
    assert r.status_code == 409 and r.json()["code"] == "use_review"


# Security review: a claim that is never worked on goes back to the pool
async def test_stale_claim_is_released_and_chased_again(client, admin_headers):
    rid = await new_report("pothole")
    await claim(client, rid, W())
    ev = (await client.post("/api/admin/clock/advance", json={"days": 3}, headers=admin_headers)).json()["events"]
    mine = [e for e in ev if e["report_id"] == rid]
    assert mine and mine[0]["type"] == "status_changed" and "open again" in mine[0]["message"]
    d = (await client.get(f"/api/reports/{rid}")).json()
    assert d["status"] == "routed" and d["assignee"] is None
    assert [j["id"] for j in (await client.get("/api/worker/reports", headers=W())).json()] == [rid]


async def test_claim_with_pending_proof_is_not_released(client, admin_headers):
    rid = await new_report("pothole")
    me = W()
    await claim(client, rid, me)
    await proof(client, rid, me)  # resolved, waiting for the reporter
    ev = (await client.post("/api/admin/clock/advance", json={"days": 3}, headers=admin_headers)).json()["events"]
    assert [e for e in ev if e["report_id"] == rid] == []


# Security review: an unreviewed proof must not block the job forever
async def test_unreviewed_proof_reopens_the_verify_fallback(client, admin_headers):
    rid = await new_report("broken bin")
    me = W()
    await claim(client, rid, me)
    await proof(client, rid, me)
    await client.post("/api/admin/clock/advance", json={"days": 3}, headers=admin_headers)
    r = await client.post(f"/api/reports/{rid}/verify", data={"citizen_id": str(uuid.uuid4()), "note": "fixed"},
                          files={"photo": ("a.jpg", JPEG, "image/jpeg")})
    assert r.status_code == 200 and r.json()["report"]["status"] == "verified"


# Security review: the overdue fallback settles the pending proof, both ways
async def _overdue_job(client, admin_headers):
    rid = await new_report("broken bin")
    me = W()
    await claim(client, rid, me)
    await proof(client, rid, me)
    await client.post("/api/admin/clock/advance", json={"days": 3}, headers=admin_headers)
    return rid, me


async def test_overdue_fallback_confirm_settles_the_proof(client, admin_headers):
    rid, _ = await _overdue_job(client, admin_headers)
    r = await client.post(f"/api/reports/{rid}/verify", data={"citizen_id": str(uuid.uuid4()), "note": "fixed"},
                          files={"photo": ("a.jpg", JPEG, "image/jpeg")})
    assert r.json()["report"]["proofs"][-1]["review"] == "confirmed"


async def test_overdue_fallback_not_fixed_returns_the_job_to_the_worker(client, admin_headers):
    rid, me = await _overdue_job(client, admin_headers)
    r = await client.post(f"/api/reports/{rid}/verify", data={"citizen_id": str(uuid.uuid4()), "note": "still broken"},
                          files={"photo": ("a.jpg", JPEG, "image/jpeg")})
    assert r.json()["report"]["status"] == "in_progress"
    job = next(j for j in (await client.get("/api/worker/reports", headers=me)).json() if j["id"] == rid)
    assert job["assignment"] == "mine" and job["review"]["state"] == "returned"
    # a fresh window: the claim is not released right away
    await client.post("/api/admin/clock/advance", json={"days": 1}, headers=admin_headers)
    assert (await client.get(f"/api/reports/{rid}")).json()["assignee"] == "worker"


async def test_fallback_rechecks_under_lock(client, admin_headers, monkeypatch):
    """A worker proof that lands while the model is judging still blocks the fallback."""
    from app.agent import verify

    rid = await new_report("broken bin")
    me = W()
    await claim(client, rid, me)
    real = verify._review_overdue

    async def stale(report, conn=None):  # the pre-check saw an overdue proof
        return True if conn is None else await real(report, conn)

    monkeypatch.setattr(verify, "_review_overdue", stale)
    await proof(client, rid, me)  # fresh proof, not overdue
    r = await client.post(f"/api/reports/{rid}/verify", data={"citizen_id": str(uuid.uuid4()), "note": "fixed"},
                          files={"photo": ("a.jpg", JPEG, "image/jpeg")})
    assert r.status_code == 409 and r.json()["code"] == "use_review"
