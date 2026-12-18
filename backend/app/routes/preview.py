"""Read-only photo preview: the client shows up to three guesses before the resident files.

Writes nothing (no report, event, subscriber, upload, geocoding or letter). The resident
may abandon it at any time; filing still goes through POST /api/reports.
"""

import asyncio
import time
from collections import defaultdict, deque

from fastapi import APIRouter, File, Form, UploadFile
from pydantic import UUID4

from ..adapters import llm
from ..agent import prompts
from ..agent.pipeline import resident_text
from ..agent.route import department_for
from ..errors import ApiError
from ..models import Guesses, Preview, PreviewChoice
from .reports import read_photo

router = APIRouter(prefix="/api")

TIMEOUT_S = 12
MAX_CHOICES = 3
LIMIT, WINDOW_S = 10, 60.0  # previews per citizen per minute (each one is a paid model call)
_recent: dict[str, deque] = defaultdict(deque)


def available() -> bool:
    """Advertised in /api/health: a vision model is configured."""
    return bool(llm.vision().order)


def _throttle(citizen_id: str) -> None:
    now = time.monotonic()
    q = _recent[citizen_id]
    while q and q[0] <= now - WINDOW_S:
        q.popleft()
    if len(q) >= LIMIT:
        raise ApiError(429, "too_many_previews", "too many previews; wait a minute")
    q.append(now)
    if len(_recent) > 10_000:  # keep memory bounded
        for k in [k for k, v in _recent.items() if not v or v[-1] <= now - WINDOW_S]:
            del _recent[k]


@router.post("/reports/preview", response_model=Preview)
async def preview_report(citizen_id: UUID4 = Form(), photo: UploadFile | None = File(default=None),
                         text: str | None = Form(default=None, max_length=1000)):
    data = await read_photo(photo) if photo else None
    if not data:
        raise ApiError(400, "missing_input", "photo is required")
    _throttle(str(citizen_id))
    try:
        async with asyncio.timeout(TIMEOUT_S):
            result = await llm.vision().complete_json(
                system=prompts.PREVIEW, user=resident_text(text), images=[data], schema=Guesses)
    except (TimeoutError, llm.LlmUnavailable) as exc:
        raise ApiError(503, "preview_unavailable", "photo preview unavailable") from exc
    choices, seen = [], set()
    for g in result.choices:
        title = g.title.strip()
        if title and title.casefold() not in seen:
            seen.add(title.casefold())
            choices.append(PreviewChoice(title=title, department=department_for(g.category)))
        if len(choices) == MAX_CHOICES:
            break
    return Preview(dangerous=result.dangerous, choices=choices)
