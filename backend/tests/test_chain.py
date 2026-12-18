"""On-chain report registry: every report and status change is anchored (§9 P1)."""

import json
from pathlib import Path

import pytest

from app import db
from app.adapters import chain as chain_adapter
from app.agent import anchor
from tests.helpers import force_status, new_report
from tests.test_contract import check

ARTIFACT = json.loads((Path(__file__).parents[2] / "chain" / "KaputtRegistry.json").read_text())


async def jobs(rid):
    async with db.pool.connection() as conn:
        return [(j["kind"], j["status"], j["state"]) for j in await (await conn.execute(
            "select kind, status, state from chain_jobs where report_id = %s order by id", (rid,))).fetchall()]


async def test_filing_and_every_status_change_are_queued(client):
    rid = await new_report("pothole")
    await force_status(rid, "in_progress")  # even a direct update, outside status.change
    await force_status(rid, "in_progress")  # no change, no job
    await force_status(rid, "resolved")
    assert await jobs(rid) == [("file", "routed", "pending"), ("status", "in_progress", "pending"),
                               ("status", "resolved", "pending")]


async def test_worker_anchors_in_order_and_writes_events(client):
    rid = await new_report("pothole")
    await force_status(rid, "in_progress")
    await anchor.run_once()
    assert [s for _, _, s in await jobs(rid)] == ["done", "done"]
    body = check("GET", "/api/reports/{report_id}/chain", await client.get(f"/api/reports/{rid}/chain"), 200)
    assert body["network"] == "fake" and body["matches"] is True and body["pending"] == 0
    assert body["filed"]["status"] == "routed" and body["filed"]["tx_hash"].startswith("0x")
    assert [t["status"] for t in body["statuses"]] == ["in_progress"]
    detail = (await client.get(f"/api/reports/{rid}")).json()
    anchored = [e for e in detail["events"] if e["type"] == "chain_anchored"]
    assert [e["payload"]["kind"] for e in anchored] == ["file", "status"]


async def test_tampering_after_anchoring_is_detected(client):
    rid = await new_report("pothole")
    await anchor.run_once()
    async with db.pool.connection() as conn:
        await conn.execute("update reports set description_ai = 'nothing happened here' where id = %s", (rid,))
    assert (await client.get(f"/api/reports/{rid}/chain")).json()["matches"] is False


async def test_reports_from_before_the_registry_are_backfilled(client):
    rid = await new_report("pothole")
    async with db.pool.connection() as conn:
        await conn.execute("delete from chain_jobs where report_id = %s", (rid,))
    await force_status(rid, "in_progress")  # a status change for a report never filed
    await anchor.run_once()
    kinds = await jobs(rid)
    # filed as of its creation, then its current status; the stray earlier job is skipped
    assert ("file", "routed", "done") in kinds
    assert ("status", "in_progress", "skipped") in kinds
    assert kinds.count(("status", "in_progress", "done")) == 1


async def test_backfill_keeps_the_real_time_to_fix(client):
    from datetime import timedelta

    from app import clock

    rid = await new_report("pothole")
    now = await clock.now()
    async with db.pool.connection() as conn:
        await conn.execute("delete from chain_jobs where report_id = %s", (rid,))
        await conn.execute("alter table reports disable trigger reports_chain")
        await conn.execute("update reports set status = 'verified', created_at = %s, updated_at = %s where id = %s",
                           (now - timedelta(days=6), now, rid))
        await conn.execute("alter table reports enable trigger reports_chain")
    await anchor.run_once()
    from app.adapters.chain import FakeChain
    from app.agent import chain_stats

    evs = [e for e in await FakeChain().read_events() if e["id"] == rid]
    row = chain_stats.compute(evs, now=int(now.timestamp()))[0]
    assert row["avg_days_to_fix"] == 6.0


async def test_failures_are_retried_and_later_jobs_wait(client, monkeypatch):
    rid = await new_report("pothole")
    await force_status(rid, "in_progress")
    calls = {"n": 0}
    real = chain_adapter.FakeChain.file_report

    async def flaky(self, *a):
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("rpc down")
        return await real(self, *a)

    monkeypatch.setattr(chain_adapter.FakeChain, "file_report", flaky)
    await anchor.run_once()
    assert [s for _, _, s in await jobs(rid)] == ["pending", "pending"]  # status waits for the filing
    await anchor.run_once(ignore_backoff=True)
    assert [s for _, _, s in await jobs(rid)] == ["done", "done"]


async def test_trail_before_anchoring(client):
    rid = await new_report("pothole")
    body = check("GET", "/api/reports/{report_id}/chain", await client.get(f"/api/reports/{rid}/chain"), 200)
    assert body["filed"] is None and body["pending"] == 1 and body["matches"] is None
    assert check("GET", "/api/reports/{report_id}/chain", await client.get("/api/reports/999999/chain"), 404)


def test_geohash_is_coarse():
    assert anchor.geohash(48.2082, 16.3738) == "u2edk8"  # Stephansplatz, a ~1 km cell
    assert len(anchor.geohash(48.2, 16.3)) == 6


async def test_fuji_adapter_on_a_real_evm():
    """The same code that talks to Fuji, against an in-memory EVM with the compiled contract."""
    from web3 import EthereumTesterProvider, Web3

    w3 = Web3(EthereumTesterProvider())
    me = w3.eth.accounts[0]
    deploy = w3.eth.contract(abi=ARTIFACT["abi"], bytecode=ARTIFACT["bytecode"]).constructor().transact({"from": me})
    address = w3.eth.wait_for_transaction_receipt(deploy).contractAddress
    fuji = chain_adapter.FujiChain(w3=w3, address=address, sender=me)
    h = "0x" + "ab" * 32
    day = 86_400
    tx1 = await fuji.file_report(7, h, "waste", "MA48", "u2edk8", "routed", 1_800_000_000)
    tx2 = await fuji.set_status(7, "verified", 1_800_000_000 + 9 * day)  # the demo clock may run ahead
    assert tx1 != tx2 and tx1.startswith("0x")
    assert await fuji.read_hash(7) == h and await fuji.read_hash(8) is None
    with pytest.raises(Exception):
        await fuji.file_report(7, h, "waste", "MA48", "u2edk8", "routed", 1_800_000_000)  # filed once only
    with pytest.raises(Exception):
        await fuji.set_status(7, "in_progress", 1_800_000_000)  # time cannot go backwards
    evs = await fuji.read_events()
    assert evs == [{"event": "filed", "id": 7, "department": "MA48", "at": 1_800_000_000},
                   {"event": "status", "id": 7, "status": "routed", "at": 1_800_000_000},
                   {"event": "status", "id": 7, "status": "verified", "at": 1_800_000_000 + 9 * day}]


async def test_switching_to_fuji_re_anchors_test_ledger_records(client, monkeypatch):
    rid = await new_report("pothole")
    await anchor.run_once()  # on the test ledger

    class Recorder(chain_adapter.FakeChain):
        network = "fuji"
        sent = []

        async def file_report(self, report_id, *a):
            self.sent.append(report_id)
            return "0x" + "cd" * 32

    monkeypatch.setattr(anchor, "get_chain", lambda: Recorder())
    await anchor.run_once()
    assert rid in Recorder.sent
    async with db.pool.connection() as conn:
        row = await (await conn.execute(
            "select network from chain_jobs where report_id = %s and kind = 'file'", (rid,))).fetchone()
    assert row["network"] == "fuji"


def test_department_stats_from_events_only():
    from app.agent import chain_stats

    d = 86_400
    ev = [
        {"event": "filed", "id": 1, "department": "MA28", "at": 0},
        {"event": "status", "id": 1, "status": "routed", "at": 0},
        {"event": "status", "id": 1, "status": "resolved", "at": 9 * d},
        {"event": "status", "id": 1, "status": "verified", "at": 10 * d},  # fixed counts at resolved
        {"event": "filed", "id": 2, "department": "MA28", "at": 0},
        {"event": "status", "id": 2, "status": "verified", "at": 5 * d},
        {"event": "filed", "id": 3, "department": "MA28", "at": 0},  # still open
        {"event": "filed", "id": 4, "department": "MA48", "at": 0},
        {"event": "status", "id": 4, "status": "rejected", "at": d},
        {"event": "status", "id": 9, "status": "resolved", "at": d},  # never filed: ignored
    ]
    rows = {r["department"]: r for r in chain_stats.compute(ev, now=20 * d)}
    ma28 = rows["MA28"]
    assert (ma28["reports"], ma28["fixed"], ma28["open"], ma28["rejected"]) == (3, 2, 1, 0)
    assert ma28["avg_days_to_fix"] == 7.0 and ma28["median_days_to_fix"] == 7.0
    assert ma28["oldest_open_days"] == 20.0
    assert rows["MA48"]["rejected"] == 1 and rows["MA48"]["avg_days_to_fix"] is None


async def test_public_stats_endpoint(client, admin_headers):
    rid = await new_report("pothole")
    await client.post("/api/admin/clock/advance", json={"days": 4}, headers=admin_headers)
    await force_status(rid, "resolved")
    await anchor.run_once()
    body = check("GET", "/api/chain/departments", await client.get("/api/chain/departments"), 200)
    assert body["network"] == "fake" and body["events"] >= 3
    ma28 = next(r for r in body["departments"] if r["department"] == "MA28")
    assert ma28["fixed"] >= 1 and ma28["avg_days_to_fix"] is not None and ma28["name"]


async def test_seed_shows_realistic_days_to_fix(client, admin_headers):
    await client.post("/api/admin/reset", headers=admin_headers)
    await anchor.run_once()
    rows = (await client.get("/api/chain/departments")).json()["departments"]
    fixed = [r for r in rows if r["fixed"]]
    assert fixed and all(r["avg_days_to_fix"] >= 1 for r in fixed)


async def test_trigger_uses_the_change_time(client, admin_headers):
    rid = await new_report("pothole")
    await client.post("/api/admin/clock/advance", json={"days": 5}, headers=admin_headers)
    await client.post(f"/api/admin/reports/{rid}/status", json={"status": "resolved"}, headers=admin_headers)
    await anchor.run_once()
    from app.adapters.chain import FakeChain
    from app.agent import chain_stats

    evs = [e for e in await FakeChain().read_events() if e["id"] == rid]
    assert chain_stats.compute(evs, now=0)[0]["avg_days_to_fix"] == 5.0


async def test_demo_reset_does_not_recycle_report_or_job_ids(client, admin_headers, conn):
    old = await new_report()
    last_job = (await (await conn.execute("select max(id) as id from chain_jobs")).fetchone())["id"]
    assert (await client.post("/api/admin/reset", headers=admin_headers)).status_code == 204
    first = await (await conn.execute("select min(id) as id, min(report_id) as rid from chain_jobs")).fetchone()
    assert first["rid"] > old and first["id"] > last_job


async def test_recover_reused_ids_and_lost_receipts(client, conn, monkeypatch):
    """Simulate a legacy reset: old ids on Fuji, new local data, retries already exhausted."""
    from web3 import EthereumTesterProvider, Web3

    w3 = Web3(EthereumTesterProvider())
    me = w3.eth.accounts[0]
    deploy = w3.eth.contract(abi=ARTIFACT["abi"], bytecode=ARTIFACT["bytecode"]).constructor().transact({"from": me})
    address = w3.eth.wait_for_transaction_receipt(deploy).contractAddress

    def connect():
        chain = chain_adapter.FujiChain(w3=w3, address=address, sender=me)
        monkeypatch.setattr(anchor, "get_chain", lambda: chain)
        monkeypatch.setattr("app.routes.chain.get_chain", lambda: chain)
        return chain

    fuji = connect()
    rid = await new_report("pothole")
    other = await new_report("broken bin", lat=48.25)
    old_hash = "0x" + "ab" * 32
    await fuji.file_report(rid, old_hash, "road", "MA28", "u2edk8", "routed", 1)
    original = await fuji.file_report(other, await anchor.content_hash(conn, other),
                                      "waste", "MA48", "u2edk8", "routed", 1)
    highest = other + 10  # There may be gaps. reportCount is not the highest id.
    await fuji.file_report(highest, old_hash, "road", "MA28", "u2edk8", "routed", 1)
    await conn.execute("update chain_jobs set state = 'failed', attempts = 8 where report_id = %s", (rid,))
    await force_status(rid, "in_progress")
    await anchor.run_once()
    assert [s for _, _, s in await jobs(rid)] == ["done", "done"]
    assert (await client.get(f"/api/reports/{other}/chain")).json()["filed"]["tx_hash"] == original
    assert fuji.contract.functions.reportCount().call() == 4
    recovered = next(e["id"] for e in await fuji.read_events() if e["id"] > highest)
    assert await fuji.read_hash(recovered) == "0x" + await anchor.content_hash(conn, rid)
    fuji = connect()  # A restart must keep the same mapping for all status changes and reads.
    await force_status(rid, "resolved")
    await force_status(rid, "verified")
    await anchor.run_once()
    trail = (await client.get(f"/api/reports/{rid}/chain")).json()
    assert trail["matches"] is True and trail["pending"] == 0
    assert [s["status"] for s in trail["statuses"]] == ["in_progress", "resolved", "verified"]
    assert all(t["explorer_url"] for t in [trail["filed"], *trail["statuses"]])
    assert await fuji.read_hash(rid) == old_hash
    assert fuji.contract.functions.reports(rid).call()[1].rstrip(b"\0") == b"routed"
    assert fuji.contract.functions.reports(recovered).call()[1].rstrip(b"\0") == b"verified"
    from uuid import uuid4

    from tests.test_worker import W, claim, proof, review

    citizen, worker = str(uuid4()), W()
    fresh = await new_report("broken bin", lat=48.29, citizen_id=citizen)
    assert fresh > recovered
    await anchor.run_once()
    assert await fuji.read_hash(fresh) == "0x" + await anchor.content_hash(conn, fresh)
    assert (await claim(client, fresh, worker)).status_code == 200
    pid = (await proof(client, fresh, worker)).json()["proof"]["id"]
    assert (await review(client, fresh, citizen, pid, "confirm")).status_code == 200
    await anchor.run_once()
    receipt = (await client.get(f"/api/reports/{fresh}/chain")).json()
    assert receipt["matches"] and not receipt["pending"]
    assert [tx["status"] for tx in receipt["statuses"]] == ["in_progress", "resolved", "verified"]
    assert (await client.get(f"/api/reports/{fresh}")).json()["chain"]["tx_hash"] == receipt["filed"]["tx_hash"]
    await conn.execute("update reports set title = 'altered' where id = %s", (rid,))
    assert (await client.get(f"/api/reports/{rid}/chain")).json()["matches"] is False


async def test_registry_scan_without_configured_deployment_block(monkeypatch):
    from web3 import EthereumTesterProvider, Web3

    w3 = Web3(EthereumTesterProvider())
    me = w3.eth.accounts[0]
    w3.provider.ethereum_tester.mine_blocks(12)
    deploy = w3.eth.contract(abi=ARTIFACT["abi"], bytecode=ARTIFACT["bytecode"]).constructor().transact({"from": me})
    receipt = w3.eth.wait_for_transaction_receipt(deploy)
    fuji = chain_adapter.FujiChain(w3=w3, address=receipt.contractAddress, sender=me)
    await fuji.file_report(3, "ab" * 32, "road", "MA28", "u2edk8", "routed", 1)
    monkeypatch.setattr(chain_adapter.settings, "fuji_registry_block", 0)
    ranges = []
    get_logs = w3.eth.get_logs

    def track(query):
        ranges.append(query["fromBlock"])
        return get_logs(query)

    monkeypatch.setattr(w3.eth, "get_logs", track)
    assert len(await fuji.read_events()) == 2
    assert ranges == [receipt.blockNumber]


async def test_reading_events_rides_out_rpc_rate_limits(monkeypatch):
    """The public Fuji RPC answers 429 when we read history in a burst; wait and retry."""
    from web3 import EthereumTesterProvider, Web3

    w3 = Web3(EthereumTesterProvider())
    me = w3.eth.accounts[0]
    deploy = w3.eth.contract(abi=ARTIFACT["abi"], bytecode=ARTIFACT["bytecode"]).constructor().transact({"from": me})
    address = w3.eth.wait_for_transaction_receipt(deploy).contractAddress
    fuji = chain_adapter.FujiChain(w3=w3, address=address, sender=me)
    await fuji.file_report(9, "0x" + "cd" * 32, "roads", "MA28", "u2edk8", "routed", 1_800_000_000)
    monkeypatch.setattr(chain_adapter, "RPC_RETRY_S", 0)
    real, calls = w3.eth.get_logs, {"n": 0}

    def flaky(params):
        calls["n"] += 1
        if calls["n"] <= 2:
            raise RuntimeError("429 Client Error: Too Many Requests")
        return real(params)

    monkeypatch.setattr(w3.eth, "get_logs", flaky)
    evs = await fuji.read_events()
    assert [e["event"] for e in evs] == ["filed", "status"] and calls["n"] >= 3


async def test_trail_survives_an_unreachable_chain(client, monkeypatch):
    from app.routes import chain as chain_route

    rid = await new_report("pothole")
    await anchor.run_once()

    class Down:  # a real chain whose RPC refuses us
        network, address = "fuji", "0x" + "11" * 20

        def tx_url(self, tx_hash):
            return f"https://testnet.snowtrace.io/tx/{tx_hash}"

        async def read_hash(self, report_id):
            raise RuntimeError("429 Client Error: Too Many Requests")

    monkeypatch.setattr(chain_route, "get_chain", lambda: Down())
    async with db.pool.connection() as conn:
        await conn.execute("update chain_jobs set network = 'fuji' where report_id = %s", (rid,))
    r = await client.get(f"/api/reports/{rid}/chain")
    assert r.status_code == 200 and r.json()["matches"] is None
