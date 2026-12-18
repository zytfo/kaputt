"""Virtual clock: real time plus an offset in days, so the demo can fast-forward.

The offset is cached in memory (single process), so reading the time never needs a
database connection; that keeps the pool free while requests already hold one.
"""

from datetime import UTC, datetime, timedelta

from . import db
from .models import Clock

_offset: int | None = None


def forget() -> None:
    """Drop the cached offset; the next read loads it from the database."""
    global _offset
    _offset = None


async def offset_days() -> int:
    global _offset
    if _offset is None:
        async with db.pool.connection() as conn:
            row = await (await conn.execute("select offset_days from app_clock where id = 1")).fetchone()
        _offset = row["offset_days"] if row else 0
    return _offset


async def now() -> datetime:
    return datetime.now(UTC) + timedelta(days=await offset_days())


async def get() -> Clock:
    off = await offset_days()
    return Clock(now=datetime.now(UTC) + timedelta(days=off), offset_days=off)


async def advance(days: int) -> Clock:
    global _offset
    async with db.pool.connection() as conn:
        row = await (await conn.execute(
            "update app_clock set offset_days = offset_days + %s where id = 1 returning offset_days",
            (days,))).fetchone()
    _offset = row["offset_days"]
    return await get()
