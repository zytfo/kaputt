from fastapi import APIRouter, File, Form, Query, UploadFile
from pydantic import UUID4

from .. import db, repo
from ..agent.pipeline import ReportIntake, create_report
from ..agent.verify import verify_fix
from ..config import settings
from ..errors import ApiError
from ..images import ImageRejected, check_pixels, detect_image_type
from ..models import MapPoint, ReportDetail, ReportSummary, Status, SubmitResult, VerifyResult

router = APIRouter(prefix="/api")


async def read_photo(photo: UploadFile | None) -> bytes | None:
    """Read an uploaded photo, enforcing the size limit and real image bytes."""
    if photo is None:
        return None
    data = await photo.read(settings.max_photo_bytes + 1)
    if len(data) > settings.max_photo_bytes:
        raise ApiError(413, "too_large", f"photo exceeds {settings.max_photo_bytes // (1024 * 1024)} MB")
    if not data:
        return None
    if detect_image_type(data) is None:
        raise ApiError(400, "not_an_image", "photo must be a JPEG, PNG or WebP image")
    try:
        check_pixels(data)
    except ImageRejected:
        raise ApiError(400, "image_too_large", "photo has too many pixels; please send a normal photo")
    return data


@router.post("/reports", status_code=201, response_model=SubmitResult)
async def post_report(
    citizen_id: UUID4 = Form(),
    lat: float = Form(ge=-90, le=90),
    lng: float = Form(ge=-180, le=180),
    photo: UploadFile | None = File(default=None),
    text: str | None = Form(default=None, max_length=1000),
    phone: str | None = Form(default=None, max_length=32),
    wallet: str | None = Form(default=None, max_length=64),
    language: str = Form(default="en", pattern="^(de|en)$"),
):
    data = await read_photo(photo)
    return await create_report(ReportIntake(
        citizen_id=str(citizen_id), lat=lat, lng=lng, photo=data, text=text, phone=phone,
        wallet=wallet, language=language, source="app"))


@router.get("/reports", response_model=list[ReportSummary])
async def my_reports(citizen_id: UUID4):
    async with db.pool.connection() as conn:
        return await repo.list_for_citizen(conn, str(citizen_id))


@router.get("/reports/{report_id}", response_model=ReportDetail)
async def get_report(report_id: int):
    async with db.pool.connection() as conn:
        return await repo.get_detail(conn, report_id)


def parse_bbox(bbox: str | None) -> tuple[float, float, float, float] | None:
    if not bbox:
        return None
    try:
        parts = tuple(float(x) for x in bbox.split(","))
    except ValueError:
        parts = ()
    if len(parts) != 4:
        raise ApiError(400, "invalid_input", "bbox must be min_lng,min_lat,max_lng,max_lat")
    return parts  # type: ignore[return-value]


@router.get("/map/reports", response_model=list[MapPoint])
async def map_reports(bbox: str | None = None, status: list[Status] | None = Query(default=None)):
    async with db.pool.connection() as conn:
        return await repo.map_points(conn, parse_bbox(bbox), status)


@router.post("/reports/{report_id}/verify", response_model=VerifyResult)
async def verify(
    report_id: int,
    citizen_id: UUID4 = Form(),
    photo: UploadFile = File(),
    note: str | None = Form(default=None, max_length=500),
):
    data = await read_photo(photo)
    if data is None:
        raise ApiError(400, "missing_input", "photo is required")
    return await verify_fix(report_id, str(citizen_id), data, note)
