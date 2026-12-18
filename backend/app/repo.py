"""SQL reads that build the contract's response models."""

from psycopg import AsyncConnection

from .errors import ApiError
from .models import AiCheck, Call, ChainRef, MapPoint, Proof, ReportDetail, ReportEvent, ReportSummary

EXPLORER_TX_URL = "https://testnet.snowtrace.io/tx/"

REPORT_COLUMNS = """r.*, ST_Y(r.location::geometry) as lat, ST_X(r.location::geometry) as lng"""


def _chain(row) -> ChainRef | None:
    h = row.get("chain_tx_hash")
    return ChainRef(tx_hash=h, explorer_url=EXPLORER_TX_URL + h) if h else None


def summary_from_row(row) -> ReportSummary:
    return ReportSummary(**{k: v for k, v in row.items() if k in ReportSummary.model_fields},
                         chain=_chain(row))


async def get_detail(conn: AsyncConnection, report_id: int) -> ReportDetail:
    row = await (await conn.execute(
        f"select {REPORT_COLUMNS} from reports r where r.id = %s", (report_id,))).fetchone()
    if not row:
        raise ApiError(404, "not_found", f"report {report_id} not found")
    events = await (await conn.execute(
        "select * from report_events where report_id = %s order by id", (report_id,))).fetchall()
    calls = await (await conn.execute(
        "select * from calls where report_id = %s order by id", (report_id,))).fetchall()
    return ReportDetail(
        **{k: v for k, v in row.items()
           if k in ReportDetail.model_fields and k not in ("events", "calls", "proofs", "assignee")},
        chain=_chain(row),
        assignee="worker" if row.get("assignee_worker_id") else None,
        merged_into=row.get("merged_into_id"),
        proofs=await proofs_for(conn, report_id),
        events=[ReportEvent(**e) for e in events],
        calls=[Call(**c) for c in calls],
    )


async def list_for_citizen(conn: AsyncConnection, citizen_id: str) -> list[ReportSummary]:
    rows = await (await conn.execute(
        f"""select {REPORT_COLUMNS} from reports r
            join report_subscribers s on s.report_id = r.id
            where s.citizen_id = %s order by r.created_at desc""", (citizen_id,))).fetchall()
    return [summary_from_row(r) for r in rows]


async def map_points(conn: AsyncConnection, bbox: tuple[float, float, float, float] | None,
                     statuses: list[str] | None) -> list[MapPoint]:
    where, params = [], {}
    if bbox:
        where.append("r.location && ST_MakeEnvelope(%(x1)s, %(y1)s, %(x2)s, %(y2)s, 4326)::geography")
        params.update(x1=bbox[0], y1=bbox[1], x2=bbox[2], y2=bbox[3])
    if statuses:
        where.append("r.status = any(%(statuses)s)")
        params["statuses"] = statuses
    rows = await (await conn.execute(
        f"select {REPORT_COLUMNS} from reports r {'where ' + ' and '.join(where) if where else ''}",
        params)).fetchall()
    return [MapPoint(**{k: v for k, v in r.items() if k in MapPoint.model_fields}) for r in rows]


def proof_from_row(p) -> Proof:
    return Proof(id=p["id"], photo_url=p["photo_url"], created_at=p["created_at"], review=p["review"],
                 review_note=p["review_note"],
                 ai_check=AiCheck(fixed=p["ai_fixed"], reason=p["ai_reason"] or "")
                 if p["ai_fixed"] is not None else None)


async def proofs_for(conn: AsyncConnection, report_id: int) -> list[Proof]:
    rows = await (await conn.execute(
        "select * from proofs where report_id = %s order by id", (report_id,))).fetchall()
    return [proof_from_row(p) for p in rows]
