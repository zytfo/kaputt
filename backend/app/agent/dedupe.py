from datetime import datetime

from psycopg import AsyncConnection

RADIUS_M = 30
WINDOW_DAYS = 30


async def find_duplicate(conn: AsyncConnection, category: str, lat: float, lng: float,
                         now: datetime) -> int | None:
    """Oldest open (not resolved) report of the same category within 30 m, filed in the last 30 days."""
    row = await (
        await conn.execute(
            """select id from reports
               where category = %(category)s
                 and status not in ('resolved', 'verified', 'rejected')
                 and created_at > %(now)s - make_interval(days => %(window)s)
                 and ST_DWithin(location, ST_SetSRID(ST_MakePoint(%(lng)s, %(lat)s), 4326)::geography, %(radius)s)
               order by created_at
               limit 1""",
            {"category": category, "now": now, "window": WINDOW_DAYS, "lng": lng, "lat": lat,
             "radius": RADIUS_M},
        )
    ).fetchone()
    return row["id"] if row else None
