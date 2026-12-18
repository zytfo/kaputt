from fastapi import APIRouter, Depends, Query, Response

from .. import clock, db, providers, repo, seed
from ..agent import status as report_status
from ..agent.follow_up import run_follow_ups
from ..agent.route import DEPARTMENT_LABEL, sla
from ..auth import require_admin
from ..config import settings
from ..errors import ApiError
from ..events import write as write_event
from ..models import (AdvanceClockIn, MergeIn, Department, DepartmentCode, DepartmentStats, ReportDetail,
                      ReportEvent, ReportSummary, RouteIn, SetProvidersIn, SetStatusIn, Stats,
                      StatsTotals, Status, UpdateDepartmentIn)

router = APIRouter(prefix="/api/admin", dependencies=[Depends(require_admin)])


@router.get("/reports", response_model=list[ReportSummary])
async def queue(department: DepartmentCode | None = None,
                status: list[Status] | None = Query(default=None),
                limit: int = Query(default=100, ge=1, le=500)):
    where, params = [], {"limit": limit}
    if department:
        where.append("r.department = %(department)s")
        params["department"] = department
    if status:
        where.append("r.status = any(%(status)s)")
        params["status"] = status
    async with db.pool.connection() as conn:
        rows = await (await conn.execute(
            f"""select {repo.REPORT_COLUMNS} from reports r
                {'where ' + ' and '.join(where) if where else ''}
                order by r.priority desc, r.created_at limit %(limit)s""", params)).fetchall()
    return [repo.summary_from_row(r) for r in rows]


@router.post("/reports/{report_id}/status", response_model=ReportDetail)
async def set_status(report_id: int, body: SetStatusIn):
    explanation = None
    if body.status == "rejected" and body.reason and body.reason.strip():
        explanation = await report_status.explain_rejection(body.reason)  # before taking a connection
    async with db.pool.connection() as conn:
        async with conn.transaction():
            await report_status.change(conn, report_id, body.status, "department", body.reason, explanation)
        return await repo.get_detail(conn, report_id)


@router.post("/reports/{report_id}/route", response_model=ReportDetail)
async def route(report_id: int, body: RouteIn):
    async with db.pool.connection() as conn:
        detail = await repo.get_detail(conn, report_id)
        now = await clock.now()
        await conn.execute(
            """update reports set department = %s, status = case when status = 'new' then 'routed' else status end,
                   due_at = %s, updated_at = %s where id = %s""",
            (body.department, now + sla(detail.category or "other", detail.severity or "medium"), now, report_id))
        await write_event(conn, report_id, "routed", "operator",
                          f"Operator routed the report to {DEPARTMENT_LABEL[body.department]}",
                          {"department": body.department})
        return await repo.get_detail(conn, report_id)


DEPARTMENTS_SQL = """select d.code, d.name, d.phone,
    (select count(*) from reports r where r.department = d.code
       and r.status not in ('verified', 'rejected', 'resolved')) as open_count
    from departments d"""


@router.post("/reports/{report_id}/merge", response_model=ReportDetail)
async def merge_report(report_id: int, body: MergeIn):
    """The operator merges this report (the duplicate) into another open report."""
    from ..agent import merge

    return await merge.merge(report_id, body.into_report_id)


@router.get("/departments", response_model=list[Department])
async def departments():
    async with db.pool.connection() as conn:
        rows = await (await conn.execute(DEPARTMENTS_SQL + " order by d.code = 'OPERATOR', d.code")).fetchall()
    return [Department(**r) for r in rows]


@router.patch("/departments/{code}", response_model=Department)
async def update_department(code: DepartmentCode, body: UpdateDepartmentIn):
    async with db.pool.connection() as conn:
        await conn.execute("update departments set phone = %s where code = %s", (body.phone, code))
        row = await (await conn.execute(DEPARTMENTS_SQL + " where d.code = %s", (code,))).fetchone()
    return Department(**row)


@router.get("/events", response_model=list[ReportEvent])
async def recent_events(limit: int = Query(default=50, ge=1, le=500)):
    async with db.pool.connection() as conn:
        rows = await (await conn.execute(
            "select * from report_events order by id desc limit %s", (limit,))).fetchall()
    return [ReportEvent(**r) for r in rows]


@router.get("/stats", response_model=Stats)
async def stats():
    async with db.pool.connection() as conn:
        t = await (await conn.execute(
            """select count(*) as reports,
                   count(*) filter (where status not in ('verified', 'rejected')) as open,
                   count(*) filter (where status = 'verified') as verified,
                   (select count(*) from report_events where type = 'duplicate_merged') as duplicates_merged,
                   (select count(*) from calls where direction = 'outbound') as calls_made,
                   (select count(*) from report_events where type = 'reminder_sent') as reminders_sent
               from reports""")).fetchone()
        deps = await (await conn.execute(
            """select d.code as department,
                   count(r.id) filter (where r.status not in ('resolved', 'verified', 'rejected')) as open,
                   count(r.id) filter (where r.status in ('resolved', 'verified')) as resolved,
                   avg(coalesce((e.payload->>'resolved_after_days')::float,
                                extract(epoch from e.created_at - r.created_at) / 86400.0)) as avg_days
               from departments d
               left join reports r on r.department = d.code
               left join lateral (
                   select * from report_events ev where ev.report_id = r.id and ev.type = 'status_changed'
                     and ev.payload->>'to' = 'resolved' order by ev.id limit 1) e on true
               group by d.code order by d.code = 'OPERATOR', d.code""")).fetchall()
    return Stats(
        totals=StatsTotals(**t),
        departments=[DepartmentStats(department=d["department"], open=d["open"], resolved=d["resolved"],
                                     avg_days_to_resolve=round(d["avg_days"], 1) if d["avg_days"] is not None else None)
                     for d in deps],
    )


@router.get("/clock")
async def get_clock():
    return await clock.get()


@router.post("/clock/advance")
async def advance_clock(body: AdvanceClockIn):
    c = await clock.advance(body.days)
    return {"clock": c, "events": await run_follow_ups()}


@router.get("/providers")
async def get_providers():
    return providers.state()


@router.patch("/providers")
async def set_providers(body: SetProvidersIn):
    return providers.update(body)


@router.post("/reset", status_code=204)
async def reset():
    if not settings.demo_mode:
        raise ApiError(403, "demo_mode_off", "reset is disabled")
    async with db.pool.connection() as conn:
        await db.reset_data(conn)
        await seed.load(conn)
    return Response(status_code=204)
