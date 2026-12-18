"""POST /api/admin/reports/{report_id}/merge: the operator joins two reports of the same issue."""

import uuid

from app import db
from tests.helpers import force_status, new_report
from tests.test_contract import check

FAR = {"lat": 48.2300, "lng": 16.4100}  # far enough apart that the pipeline does not merge them


async def two(client):
    a_citizen, b_citizen = str(uuid.uuid4()), str(uuid.uuid4())
    keep = await new_report("pothole", citizen_id=a_citizen)
    dup = await new_report("broken bench", citizen_id=b_citizen, **FAR)  # other category, other place
    return keep, dup, a_citizen, b_citizen


def merge(client, dup, into, headers):
    return client.post(f"/api/admin/reports/{dup}/merge", json={"into_report_id": into}, headers=headers)


async def test_merge_moves_reporters_and_closes_the_duplicate(client, admin_headers):
    keep, dup, _, b = await two(client)
    before = (await client.get(f"/api/reports/{keep}")).json()
    r = await merge(client, dup, keep, admin_headers)
    body = check("POST", "/api/admin/reports/{report_id}/merge", r, 200)
    assert body["id"] == keep and body["reporter_count"] == 2 and body["priority"] == before["priority"] + 1
    assert body["events"][-1]["type"] == "duplicate_merged" and body["events"][-1]["payload"]["merged_from"] == dup

    gone = (await client.get(f"/api/reports/{dup}")).json()
    assert gone["status"] == "rejected" and gone["merged_into"] == keep
    assert f"#{keep}" in gone["rejection_reason"]
    assert gone["events"][-1]["payload"]["merged_into"] == keep

    mine = [x["id"] for x in (await client.get("/api/reports", params={"citizen_id": b})).json()]
    assert keep in mine  # the second resident now follows the kept report


async def test_merge_counts_a_shared_reporter_once(client, admin_headers):
    me = str(uuid.uuid4())
    keep = await new_report("pothole", citizen_id=me)
    dup = await new_report("broken bench", citizen_id=me, **FAR)
    body = (await merge(client, dup, keep, admin_headers)).json()
    assert body["reporter_count"] == 1


async def test_merged_duplicate_is_not_chased(client, admin_headers):
    keep, dup, _, _ = await two(client)
    await merge(client, dup, keep, admin_headers)
    ev = (await client.post("/api/admin/clock/advance", json={"days": 10}, headers=admin_headers)).json()["events"]
    assert [e for e in ev if e["report_id"] == dup] == []


async def test_merge_rules(client, admin_headers):
    keep, dup, _, _ = await two(client)
    assert (await merge(client, dup, keep, {})).status_code == 401
    assert check("POST", "/api/admin/reports/{report_id}/merge", await merge(client, keep, keep, admin_headers), 400)
    assert check("POST", "/api/admin/reports/{report_id}/merge", await merge(client, dup, 999999, admin_headers), 404)
    await force_status(keep, "verified")  # closed reports cannot take part
    r = await merge(client, dup, keep, admin_headers)
    assert check("POST", "/api/admin/reports/{report_id}/merge", r, 409)["code"] == "not_mergeable"


async def test_a_worker_job_cannot_be_merged_away(client, admin_headers):
    keep, dup, _, _ = await two(client)
    async with db.pool.connection() as conn:
        await conn.execute("update reports set assignee_worker_id = 'w', status = 'in_progress' where id = %s", (dup,))
    assert (await merge(client, dup, keep, admin_headers)).json()["code"] == "not_mergeable"
    # merging into a worker's job is fine
    assert (await merge(client, keep, dup, admin_headers)).status_code == 200
