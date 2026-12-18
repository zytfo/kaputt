"""Confirm a fix by comparing the before photo with a resident's after photo."""

from .. import clock, db, events, repo, storage
from ..adapters import llm
from ..config import settings
from ..errors import ApiError
from ..images import detect_image_type
from ..models import VerifyJudgement, VerifyResult
from . import prompts, status
from .pipeline import resident_text


async def verify_fix(report_id: int, citizen_id: str, photo: bytes, note: str | None = None) -> VerifyResult:
    async with db.pool.connection() as conn:
        report = await repo.get_detail(conn, report_id)
        if report.status not in ("resolved", "in_progress"):
            raise status.InvalidTransition(report.status, "verified")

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

        ext = {"image/png": "png", "image/webp": "webp"}.get(detect_image_type(photo) or "", "jpg")
        url = storage.save(photo, f"{report_id}-after.{ext}")
        await conn.execute("update reports set photo_after_url = %s, updated_at = %s where id = %s",
                           (url, await clock.now(), report_id))

        async with conn.transaction():
            if judgement.fixed:
                await status.change(conn, report_id, "verified", "agent")
                await events.write(conn, report_id, "verified", "agent",
                                   f"Erledigt ✓ Fix confirmed from the resident's photo. {judgement.reason}",
                                   {"citizen_id": citizen_id})
            else:
                if report.status == "resolved":
                    await status.change(conn, report_id, "in_progress", "agent")
                await events.write(conn, report_id, "verify_failed", "agent",
                                   f"Resident reports the issue persists: {judgement.reason}",
                                   {"citizen_id": citizen_id})
        return VerifyResult(fixed=judgement.fixed, reason=judgement.reason,
                            report=await repo.get_detail(conn, report_id), reward=None)
