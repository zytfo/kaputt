from fastapi import APIRouter, File, Form, Header, UploadFile
from pydantic import UUID4

from ..agent import worker
from ..errors import ApiError
from ..models import DepartmentCode, ReportDetail, ReviewIn, WorkerJob
from .reports import read_photo

router = APIRouter(prefix="/api")


def worker_id(x_worker_id: str | None) -> str:
    from uuid import UUID

    try:
        u = UUID(x_worker_id or "")
    except ValueError:
        raise ApiError(400, "invalid_input", "X-Worker-Id header must be a UUID")
    if u.version != 4:
        raise ApiError(400, "invalid_input", "X-Worker-Id header must be a UUID")
    return str(u)


@router.get("/worker/reports", response_model=list[WorkerJob])
async def jobs(department: DepartmentCode | None = None, x_worker_id: str | None = Header(default=None)):
    return await worker.list_jobs(worker_id(x_worker_id), department)


@router.post("/worker/reports/{report_id}/claim", response_model=WorkerJob)
async def claim(report_id: int, x_worker_id: str | None = Header(default=None)):
    return await worker.claim(report_id, worker_id(x_worker_id))


@router.post("/worker/reports/{report_id}/proof", status_code=201, response_model=WorkerJob)
async def proof(report_id: int, attempt_id: UUID4 = Form(), photo: UploadFile = File(),
                x_worker_id: str | None = Header(default=None)):
    me = worker_id(x_worker_id)
    data = await read_photo(photo)
    if data is None:
        raise ApiError(400, "missing_input", "photo is required")
    return await worker.submit_proof(report_id, me, str(attempt_id), data)


@router.post("/reports/{report_id}/review", response_model=ReportDetail)
async def review(report_id: int, body: ReviewIn):
    return await worker.review(report_id, str(body.citizen_id), body.proof_id, body.decision, body.note)
