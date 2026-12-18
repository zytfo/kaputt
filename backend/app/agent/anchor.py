"""Anchor worker (§9 P1): sends queued filings and status changes to the registry.

The trigger in schema.sql fills chain_jobs in the same transaction as the change, so
nothing is lost if the chain is down: jobs wait and are retried with backoff. Jobs of
one report go in order; a filing always comes before its status changes.
"""

import asyncio
import hashlib
import json
import logging
from datetime import timedelta

from .. import db, events
from ..adapters.chain import FakeChain, FujiChain, get_chain
from ..config import settings

log = logging.getLogger(__name__)

BATCH = 50
MAX_ATTEMPTS = 8
NETWORK_LABEL = {"fuji": "Avalanche Fuji", "fake": "the test ledger"}
_BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz"


def geohash(lat: float, lng: float, precision: int = 6) -> str:
    """Standard geohash; 6 characters is a cell of about 1.2 x 0.6 km."""
    lat_r, lng_r, bits, out, even = [-90.0, 90.0], [-180.0, 180.0], 0, [], True
    n = 0
    while len(out) < precision:
        r, v = (lng_r, lng) if even else (lat_r, lat)
        mid = (r[0] + r[1]) / 2
        bits = bits * 2 + (v >= mid)
        r[0 if v >= mid else 1] = mid
        even, n = not even, n + 1
        if n == 5:
            out.append(_BASE32[bits])
            bits = n = 0
    return "".join(out)


def _photo_sha(url: str | None) -> str | None:
    if not url:
        return None
    path = settings.uploads_dir / url.rsplit("/", 1)[-1]
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else None


async def content_hash(conn, report_id: int) -> str:
    """keccak256 of the report's content as filed: proves later that nothing was altered."""
    from web3 import Web3

    r = await (await conn.execute(
        """select id, created_at, category, title, description_raw, description_ai, photo_before_url,
                  ST_Y(location::geometry) as lat, ST_X(location::geometry) as lng
           from reports where id = %s""", (report_id,))).fetchone()
    doc = {"id": r["id"], "created_at": r["created_at"].isoformat(), "category": r["category"],
           "title": r["title"], "description_raw": r["description_raw"], "description_ai": r["description_ai"],
           "lat": round(r["lat"], 6), "lng": round(r["lng"], 6), "photo_sha256": _photo_sha(r["photo_before_url"])}
    return Web3.keccak(text=json.dumps(doc, sort_keys=True, separators=(",", ":"))).hex().removeprefix("0x")


async def _backfill(conn) -> None:
    """Reports created before the registry (or the trigger) get a filing with their current status."""
    filed = await (await conn.execute(
        """insert into chain_jobs (report_id, kind, status, at)
           select id, 'file', 'routed', created_at from reports r
           where not exists (select 1 from chain_jobs j where j.report_id = r.id and j.kind = 'file')
           order by id returning report_id""")).fetchall()
    if filed:  # then the current status, as its own change (after the filing, so it is not skipped)
        await conn.execute(
            """insert into chain_jobs (report_id, kind, status, at)
               select id, 'status', status, updated_at from reports
               where id = any(%s) and status not in ('new', 'routed') order by id""",
            ([r["report_id"] for r in filed],))


async def _reconcile(conn, chain: FujiChain) -> None:
    """Reserve old Fuji ids and repair unanchored reports from a pre-fix reset.

    Share the report sequence so a replacement id can never be assigned to a future report.
    Keep the local report id (and thus links, subscribers, proofs and the content hash) intact.
    """
    if not chain.filings:
        return
    highest = max(chain.filings)
    async with conn.transaction():
        # Block concurrent report inserts only during local sequence allocation, never during RPC.
        await conn.execute("lock table reports in share row exclusive mode")
        await conn.execute(
            """select setval('reports_id_seq', %s, true) from reports_id_seq
               where last_value < %s or (last_value = %s and not is_called)""",
            (highest, highest, highest))
        rows = await (await conn.execute(
            """select id, report_id, coalesce(registry_id, report_id) as target from chain_jobs
               where kind = 'file' and state in ('pending', 'failed')
                 and coalesce(registry_id, report_id) <= %s order by id for update""", (highest,))).fetchall()
        for row in rows:
            existing = chain.filings.get(row["target"])
            if not existing:
                continue
            # A matching filing means only the receipt was lost. Reuse its transaction.
            same = existing[0] == await content_hash(conn, row["report_id"])
            await conn.execute(
                """update chain_jobs set registry_id = case when %s then registry_id else nextval('reports_id_seq') end,
                       state = 'pending', attempts = 0, last_error = null, next_try_at = created_at
                   where id = %s""", (same, row["id"]))


async def run_once(ignore_backoff: bool = False) -> int:
    """Send what is due. Returns the number of jobs anchored."""
    chain = get_chain()
    reconcile = isinstance(chain, FujiChain) and not chain.reconciled
    if reconcile:
        await chain.read_events()
    async with db.pool.connection() as conn:
        await _backfill(conn)
        if chain.network == "fuji":  # records made on the test ledger go to the real chain too
            await conn.execute("""update chain_jobs set state = 'pending', tx_hash = null, network = null,
                                      attempts = 0, next_try_at = now()
                                  where network = 'fake' and state = 'done'""")
        if reconcile:
            await _reconcile(conn, chain)
            chain.reconciled = True
        due = await (await conn.execute(
            f"""select * from chain_jobs where state = 'pending' {"" if ignore_backoff else "and next_try_at <= now()"}
                order by (kind <> 'file'), id limit {BATCH}""")).fetchall()
    done, blocked = 0, set()
    for job in due:
        rid = job["report_id"]
        if rid in blocked:
            continue
        async with db.pool.connection() as conn:
            filed = await (await conn.execute(
                "select id, state, registry_id from chain_jobs where report_id = %s and kind = 'file' order by id limit 1",
                (rid,))).fetchone()
            if not filed:  # demo reset during this batch
                continue
            target = filed["registry_id"] or rid
            if job["kind"] == "status":
                if filed["state"] != "done":
                    blocked.add(rid)
                    continue
                if job["id"] < filed["id"]:  # older than the filing, which recorded the status then
                    await conn.execute("update chain_jobs set state = 'skipped' where id = %s", (job["id"],))
                    continue
                earlier = await (await conn.execute(
                    """select 1 from chain_jobs where report_id = %s and kind = 'status' and state = 'pending'
                       and id < %s limit 1""", (rid, job["id"]))).fetchone()
                if earlier:  # keep the order of status changes
                    blocked.add(rid)
                    continue
                h = None
            else:
                h = await content_hash(conn, rid)
                r = await (await conn.execute(
                    """select category, department, ST_Y(location::geometry) as lat, ST_X(location::geometry) as lng
                       from reports where id = %s""", (rid,))).fetchone()
        at = int((job["at"] or job["created_at"]).timestamp())
        try:  # no connection held while waiting for the chain
            if job["kind"] == "file":
                existing = chain.filings.get(target) if isinstance(chain, FujiChain) else None
                if existing and existing[0] == h:
                    tx = existing[1]
                else:
                    tx = await chain.file_report(target, h, r["category"] or "other", r["department"] or "OPERATOR",
                                                 geohash(r["lat"], r["lng"]), job["status"], at)
            else:
                tx = await chain.set_status(target, job["status"], at)
        except Exception as e:
            blocked.add(rid)
            await _failed(job, e)
            continue
        await _done(job, chain, tx, h)
        done += 1
    return done


async def _failed(job, error: Exception) -> None:
    attempts = job["attempts"] + 1
    log.warning("anchoring job %s failed (%s): %s", job["id"], attempts, error)
    async with db.pool.connection() as conn:
        await conn.execute(
            """update chain_jobs set attempts = %s, last_error = %s, next_try_at = now() + %s,
                   state = case when %s >= %s then 'failed' else 'pending' end where id = %s""",
            (attempts, str(error)[:300], timedelta(seconds=5 * 2 ** attempts), attempts, MAX_ATTEMPTS, job["id"]))


async def _done(job, chain, tx: str, h: str | None) -> None:
    rid, net = job["report_id"], chain.network
    async with db.pool.connection() as conn:
        async with conn.transaction():
            result = await conn.execute(
                """update chain_jobs set state = 'done', tx_hash = %s, network = %s, content_hash = %s,
                       done_at = now() where id = %s""", (tx, net, h, job["id"]))
            if not result.rowcount:  # reset while the transaction was in flight
                return
            if job["kind"] == "file" and not isinstance(chain, FakeChain):
                await conn.execute("update reports set chain_tx_hash = %s where id = %s", (tx, rid))
            what = "report filed" if job["kind"] == "file" else f"status {job['status'].replace('_', ' ')}"
            await events.write(conn, rid, "chain_anchored", "agent", f"Recorded on {NETWORK_LABEL[net]}: {what}",
                               {"kind": job["kind"], "status": job["status"], "tx_hash": tx,
                                "explorer_url": chain.tx_url(tx), "network": net})


async def loop(interval_s: float = 3.0) -> None:
    while True:
        try:
            await run_once()
        except Exception as e:
            log.warning("anchor run failed: %s", e)
        await asyncio.sleep(interval_s)
