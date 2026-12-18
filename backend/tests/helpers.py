import uuid

from app import db
from app.agent import pipeline
from app.agent.pipeline import ReportIntake


async def new_report(text="broken bin", lat=48.2167, lng=16.3958, citizen_id=None) -> int:
    r = await pipeline.create_report(ReportIntake(
        citizen_id=citizen_id or str(uuid.uuid4()), lat=lat, lng=lng, text=text))
    return r.report.id


async def force_status(report_id: int, status: str) -> None:
    async with db.pool.connection() as conn:
        await conn.execute("update reports set status = %s where id = %s", (status, report_id))
