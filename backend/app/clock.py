"""Virtual clock: real time plus an offset in days, so the demo can fast-forward."""

from datetime import UTC, datetime, timedelta

from . import db
from .models import Clock


async def offset_days() -> int:
    async with db.pool.connection() as conn:
        row = await (await conn.execute("select offset_days from app_clock where id = 1")).fetchone()
    return row["offset_days"] if row else 0


async def now() -> datetime:
    return datetime.now(UTC) + timedelta(days=await offset_days())


async def get() -> Clock:
    off = await offset_days()
    return Clock(now=datetime.now(UTC) + timedelta(days=off), offset_days=off)


async def advance(days: int) -> Clock:
    async with db.pool.connection() as conn:
        await conn.execute("update app_clock set offset_days = offset_days + %s where id = 1", (days,))
    return await get()
