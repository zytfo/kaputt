"""Confirm a fix by comparing the before photo with a resident's after photo."""

from datetime import timedelta

from .. import clock, db, events, repo, storage
from ..adapters import llm
from ..config import settings
from ..errors import ApiError
from ..images import detect_image_type
from ..models import VerifyJudgement, VerifyResult
from . import prompts, status
from .pipeline import resident_text


REVIEW_TTL = timedelta(days=2)  # after this an unreviewed worker proof no longer blocks /verify


async def _review_overdue(report) -> bool:
    pending = [p for p in report.proofs if p.review == "pending"]
    return bool(pending) and pending[-1].created_at <= await clock.now() - REVIEW_TTL


async def verify_fix(report_id: int, citizen_id: str, photo: bytes, note: str | None = None) -> VerifyResult:
    """Any resident may confirm (a passer-by, per spec); the model must judge the photo.

    The model call runs without a DB connection; the result is applied in one transaction,
    where status.change re-checks the report's status under a row lock.
    """
    async with db.pool.connection() as conn:
        report = await repo.get_detail(conn, report_id)
    if report.status not in ("resolved", "in_progress"):
        raise status.InvalidTransition(report.status, "verified")
    if report.assignee == "worker" and not await _review_overdue(report):
        # a worker's job is closed by the reporter's review, unless nobody reviewed it in time
        raise ApiError(409, "use_review", "a worker holds this job; review the worker's photo instead")

    before = None
    if report.photo_before_url:
        path = settings.uploads_dir / report.photo_before_url.rsplit("/", 1)[-1]
        before = path.read_bytes() if path.exists() else None
    try:
        judgement = await llm.vision().complete_json(
            system=prompts.VERIFY,
            user=("The first image is BEFORE, the second is AFTER. " if before else
                  "There is no BEFORE photo; judge the AFTER photo against the description. ")
                 + f"Reported problem: {report.title}. {report.description_ai}\n"
                 + f"Resident's note: {resident_text(note)}",
            images=[before, photo] if before else [photo],
            schema=VerifyJudgement,
        )
    except llm.LlmUnavailable:
        # Never approve a fix we could not check.
        raise ApiError(503, "llm_unavailable", "could not check the photo right now; try again later")

    async with db.pool.connection() as conn:
        async with conn.transaction():
            if judgement.fixed:
                await status.change(conn, report_id, "verified", "agent")
                ext = {"image/png": "png", "image/webp": "webp"}.get(detect_image_type(photo) or "", "jpg")
                url = storage.save(photo, f"{report_id}-after.{ext}")  # kept only as proof of a fix
                await conn.execute("update reports set photo_after_url = %s, updated_at = %s where id = %s",
                                   (url, await clock.now(), report_id))
                await events.write(conn, report_id, "verified", "agent",
                                   f"Erledigt ✓ Fix confirmed from a resident's photo. {judgement.reason}")
            else:
                current = await (await conn.execute(
                    "select status from reports where id = %s for update", (report_id,))).fetchone()
                if current["status"] == "resolved":
                    await status.change(conn, report_id, "in_progress", "agent")
                elif current["status"] != "in_progress":
                    raise status.InvalidTransition(current["status"], "in_progress")
                await events.write(conn, report_id, "verify_failed", "agent",
                                   f"Resident reports the issue persists: {judgement.reason}")
        return VerifyResult(fixed=judgement.fixed, reason=judgement.reason,
                            report=await repo.get_detail(conn, report_id), reward=None)
