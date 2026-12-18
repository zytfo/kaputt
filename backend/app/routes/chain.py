from fastapi import APIRouter

from .. import db
from ..adapters.chain import FakeChain, address_url, get_chain
from ..agent import anchor
from ..errors import ApiError
from ..models import ChainDepartment, ChainStats, ChainTrail, ChainTx

router = APIRouter(prefix="/api")


@router.get("/reports/{report_id}/chain", response_model=ChainTrail)
async def chain_trail(report_id: int):
    """Public: the report's on-chain trail and whether the database still matches it."""
    chain = get_chain()
    async with db.pool.connection() as conn:
        if not await (await conn.execute("select 1 from reports where id = %s", (report_id,))).fetchone():
            raise ApiError(404, "not_found", f"report {report_id} not found")
        jobs = await (await conn.execute(
            "select * from chain_jobs where report_id = %s order by id", (report_id,))).fetchall()
        now_hash = await anchor.content_hash(conn, report_id)
    done = [j for j in jobs if j["state"] == "done"]
    filed = next((j for j in done if j["kind"] == "file"), None)
    network = filed["network"] if filed else chain.network
    real = network == "fuji" and not isinstance(chain, FakeChain)

    def tx(j) -> ChainTx:
        return ChainTx(kind=j["kind"], status=j["status"], tx_hash=j["tx_hash"],
                       explorer_url=chain.tx_url(j["tx_hash"]) if real else None, anchored_at=j["done_at"])

    matches = None
    if filed:
        try:
            anchored = (await chain.read_hash(filed["registry_id"] or report_id) if real else None) or filed["content_hash"]
            matches = anchored.removeprefix("0x") == now_hash
        except Exception:  # RPC down or rate-limited: show the trail, leave the check open
            matches = None
    address = chain.address if real else None
    return ChainTrail(network=network, contract_address=address, contract_url=address_url(address),
                      content_hash=("0x" + filed["content_hash"]) if filed else None, matches=matches,
                      filed=tx(filed) if filed else None,
                      statuses=[tx(j) for j in done if j["kind"] == "status"],
                      pending=sum(j["state"] == "pending" for j in jobs))


@router.get("/chain/departments", response_model=ChainStats)
async def department_stats():
    """Public: how fast each department fixes things, from registry events only."""
    from .. import clock
    from ..agent import chain_stats
    from ..agent.route import DEPARTMENT_LABEL

    chain = get_chain()
    try:
        evs = await chain.read_events()
    except Exception as e:
        raise ApiError(503, "chain_unavailable", f"could not read the registry: {e}"[:200])
    now = await clock.now()
    rows = chain_stats.compute(evs, now=int(now.timestamp()))
    real = not isinstance(chain, FakeChain)
    address = chain.address if real else None
    return ChainStats(network=chain.network, contract_address=address, contract_url=address_url(address),
                      events=len(evs), as_of=now,
                      departments=[ChainDepartment(**r, name=DEPARTMENT_LABEL.get(r["department"], r["department"]))
                                   for r in rows])
