from fastapi import APIRouter, Depends

from .. import clock
from ..auth import require_admin
from ..models import AdvanceClockIn

router = APIRouter(prefix="/api/admin", dependencies=[Depends(require_admin)])


@router.get("/clock")
async def get_clock():
    return await clock.get()


@router.post("/clock/advance")
async def advance_clock(body: AdvanceClockIn):
    c = await clock.advance(body.days)
    return {"clock": c, "events": []}
