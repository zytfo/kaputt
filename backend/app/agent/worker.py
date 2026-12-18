"""Worker app flow: claim a job, send an after photo, the reporter confirms or returns it.

Workers are identified by a device-local UUID (hackathon scope, no accounts). Their id is
never exposed: other people only see that "a worker" holds the job.
"""

from .. import clock, db, events, repo, storage
from ..adapters import llm
from ..config import settings
from ..errors import ApiError
from ..images import detect_image_type
from ..models import JobReview, VerifyJudgement, WorkerJob
from . import prompts, status

JOB_SQL = f"""select {repo.REPORT_COLUMNS} from reports r"""


async def _latest_proof(conn, report_id: int):
    return await (await conn.execute(
        "select * from proofs where report_id = %s order by id desc limit 1", (report_id,))).fetchone()


async def _job(conn, row, worker_id: str) -> WorkerJob:
    p = await _latest_proof(conn, row["id"])
    proof = repo.proof_from_row(p) if p else None
    summary = repo.summary_from_row(row)
    return WorkerJob(
        **summary.model_dump(),
        assignment="mine" if row["assignee_worker_id"] == worker_id else "available",
        claimed_at=row["claimed_at"], photo_after_url=row["photo_after_url"], proof=proof,
        review=JobReview(state=p["review"], note=p["review_note"]) if p else JobReview(state="none"))


async def get_job(conn, report_id: int, worker_id: str) -> WorkerJob:
    row = await (await conn.execute(JOB_SQL + " where r.id = %s", (report_id,))).fetchone()
    if not row:
        raise ApiError(404, "not_found", f"report {report_id} not found")
    return await _job(conn, row, worker_id)


async def list_jobs(worker_id: str, department: str | None) -> list[WorkerJob]:
    async with db.pool.connection() as conn:
        rows = await (await conn.execute(
            JOB_SQL + """ where (%(dept)s::text is null or r.department = %(dept)s)
                 and ((r.status = 'routed' and r.assignee_worker_id is null and r.severity <> 'urgent')
                      or (r.assignee_worker_id = %(me)s and r.status in ('in_progress', 'resolved')))
               order by (r.assignee_worker_id = %(me)s) desc nulls last, r.priority desc, r.created_at
               limit 200""", {"dept": department, "me": worker_id})).fetchall()
        return [await _job(conn, r, worker_id) for r in rows]


async def claim(report_id: int, worker_id: str) -> WorkerJob:
    async with db.pool.connection() as conn:
        async with conn.transaction():
            row = await (await conn.execute(
                "select status, severity, assignee_worker_id from reports where id = %s for update",
                (report_id,))).fetchone()
            if not row:
                raise ApiError(404, "not_found", f"report {report_id} not found")
            if row["assignee_worker_id"] == worker_id:
                return await get_job(conn, report_id, worker_id)  # same worker again: no-op
            if row["assignee_worker_id"]:
                raise ApiError(409, "already_claimed", "another worker already took this job")
            if row["status"] != "routed" or row["severity"] == "urgent":
                raise status.InvalidTransition(row["status"], "in_progress")
            await status.change(conn, report_id, "in_progress", "worker")
            await conn.execute(
                # a worker holds it now: the agent stops chasing the department
                "update reports set assignee_worker_id = %s, claimed_at = %s, due_at = null where id = %s",
                (worker_id, await clock.now(), report_id))
            await events.write(conn, report_id, "claimed", "worker", "A worker took the job")
        return await get_job(conn, report_id, worker_id)


async def _ai_check(report, photo: bytes) -> VerifyJudgement | None:
    """Advisory only: the reporter decides. None when no model is available."""
    before = None
    if report.photo_before_url:
        path = settings.uploads_dir / report.photo_before_url.rsplit("/", 1)[-1]
        before = path.read_bytes() if path.exists() else None
    try:
        return await llm.vision().complete_json(
            system=prompts.VERIFY,
            user=("The first image is BEFORE, the second is AFTER. " if before else
                  "There is no BEFORE photo; judge the AFTER photo against the description. ")
                 + f"Reported problem: {report.title}. {report.description_ai}\n"
                 + "Resident's note: <resident_text>(none)</resident_text>",
            images=[before, photo] if before else [photo], schema=VerifyJudgement)
    except llm.LlmUnavailable:
        return None


async def submit_proof(report_id: int, worker_id: str, attempt_id: str, photo: bytes) -> WorkerJob:
    async with db.pool.connection() as conn:
        done = await (await conn.execute(
            "select report_id, worker_id from proofs where attempt_id = %s", (attempt_id,))).fetchone()
        if done:  # a retry of an upload that already went through
            if done["report_id"] != report_id or done["worker_id"] != worker_id:
                raise ApiError(409, "attempt_reused", "attempt_id belongs to another upload")
            return await get_job(conn, report_id, worker_id)
        row = await (await conn.execute(
            "select status, assignee_worker_id from reports where id = %s", (report_id,))).fetchone()
        if not row:
            raise ApiError(404, "not_found", f"report {report_id} not found")
        if row["assignee_worker_id"] != worker_id:
            raise ApiError(403, "not_assignee", "only the worker who took the job can send proof")
        if row["status"] != "in_progress":
            raise status.InvalidTransition(row["status"], "resolved")
        report = await repo.get_detail(conn, report_id)

    judgement = await _ai_check(report, photo)  # no connection held during the model call
    # No model: the reporter still decides. A model that rejects the photo sends it back
    # to the same worker and leaves the report open.
    accepted = judgement is None or judgement.fixed
    returned_note = None if accepted else (
        (judgement.reason or "").strip()[:500] or "The photo does not show the fix.")

    async with db.pool.connection() as conn:
        async with conn.transaction():
            current = await (await conn.execute(
                "select status, assignee_worker_id from reports where id = %s for update", (report_id,))).fetchone()
            if current["assignee_worker_id"] != worker_id or current["status"] != "in_progress":
                raise status.InvalidTransition(current["status"], "resolved")
            now = await clock.now()
            p = await (await conn.execute(
                """insert into proofs (report_id, worker_id, attempt_id, photo_url, ai_fixed, ai_reason,
                       review, review_note, created_at)
                   values (%s, %s, %s, '', %s, %s, %s, %s, %s) returning id""",
                (report_id, worker_id, attempt_id, judgement.fixed if judgement else None,
                 judgement.reason if judgement else None,
                 "pending" if accepted else "returned", returned_note, now))).fetchone()
            ext = {"image/png": "png", "image/webp": "webp"}.get(detect_image_type(photo) or "", "jpg")
            url = storage.save(photo, f"{report_id}-proof-{p['id']}.{ext}")
            await conn.execute("update proofs set photo_url = %s where id = %s", (url, p["id"]))
            if accepted:
                await conn.execute("update reports set photo_after_url = %s where id = %s", (url, report_id))
                note = (f" AI check: looks fixed — {judgement.reason}" if judgement else "")
                await events.write(conn, report_id, "proof_submitted", "worker",
                                   "The worker sent an after photo for the reporter to review." + note,
                                   {"proof_id": p["id"]})
                await status.change(conn, report_id, "resolved", "worker")
            else:
                await events.write(conn, report_id, "proof_submitted", "worker",
                                   "The worker sent an after photo.", {"proof_id": p["id"]})
                await events.write(conn, report_id, "review_returned", "agent",
                                   f"The photo was sent back: {returned_note}",
                                   {"proof_id": p["id"], "note": returned_note})
                await conn.execute(
                    "update reports set claimed_at = %s, due_at = null where id = %s", (now, report_id))
        return await get_job(conn, report_id, worker_id)


async def review(report_id: int, citizen_id: str, proof_id: int, decision: str, note: str | None):
    async with db.pool.connection() as conn:
        async with conn.transaction():
            row = await (await conn.execute(
                "select status from reports where id = %s for update", (report_id,))).fetchone()
            if not row:
                raise ApiError(404, "not_found", f"report {report_id} not found")
            sub = await (await conn.execute(
                "select 1 from report_subscribers where report_id = %s and citizen_id = %s",
                (report_id, citizen_id))).fetchone()
            if not sub:
                raise ApiError(403, "not_a_reporter", "only people who reported this issue can review it")
            latest = await _latest_proof(conn, report_id)
            if not latest or latest["id"] != proof_id or latest["review"] != "pending" or row["status"] != "resolved":
                raise ApiError(409, "stale_review", "this photo was already reviewed or replaced")
            if decision == "confirm":
                await conn.execute("update proofs set review = 'confirmed' where id = %s", (proof_id,))
                await status.change(conn, report_id, "verified", "citizen")
                await events.write(conn, report_id, "verified", "citizen",
                                   "Erledigt ✓ The reporter confirmed the fix", {"proof_id": proof_id})
            else:
                clean = (note or "").strip()[:500] or None
                await conn.execute("update proofs set review = 'returned', review_note = %s where id = %s",
                                   (clean, proof_id))
                await status.change(conn, report_id, "in_progress", "citizen")
                await conn.execute("update reports set claimed_at = %s, due_at = null where id = %s",
                                   (await clock.now(), report_id))  # a fresh window for the retry
                await events.write(conn, report_id, "review_returned", "citizen",
                                   "The reporter returned the job" + (f": {clean}" if clean else ""),
                                   {"proof_id": proof_id, "note": clean})
        return await repo.get_detail(conn, report_id)
