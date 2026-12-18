from psycopg import AsyncConnection
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool

from .config import BACKEND_DIR, settings

pool = AsyncConnectionPool(
    settings.database_url, open=False, min_size=2, max_size=20, timeout=10,
    kwargs={"row_factory": dict_row, "autocommit": True},
)

DATA_TABLES = ["chain_jobs", "report_events", "calls", "proofs", "report_subscribers", "reports"]


async def apply_schema() -> None:
    sql = (BACKEND_DIR / "schema.sql").read_text()
    async with pool.connection() as conn:
        await conn.execute(sql)


async def reset_data(conn: AsyncConnection) -> None:
    """Wipe all report data and reset the virtual clock. Departments are kept."""
    # Fuji keeps its filings forever. Also never let an in-flight job finish on a new row.
    await conn.execute(f"truncate {', '.join(DATA_TABLES)} continue identity cascade")
    await conn.execute("update app_clock set offset_days = 0")
    await conn.execute("update departments set phone = null")
    from . import clock

    clock.forget()
