import os
from pathlib import Path

import psycopg
import pytest
from dotenv import dotenv_values

ROOT_ENV = dotenv_values(Path(__file__).resolve().parents[2] / ".env")
TEST_DB_URL = os.environ.get("TEST_DATABASE_URL") or ROOT_ENV.get(
    "TEST_DATABASE_URL", "postgresql://kaputt:kaputt@localhost:5432/kaputt_test"
)
ADMIN_TOKEN = "test-token"

# Configure the app for tests before it is imported anywhere.
os.environ.update(
    DATABASE_URL=TEST_DB_URL,
    ADMIN_TOKEN=ADMIN_TOKEN,
    DEMO_MODE="true",
    LLM_VISION="fake",
    LLM_TEXT="fake",
    LLM_FALLBACK="fake",
    VOICE="fake",
    CHAIN="fake",
    GEOCODER="fake",
    RUN_SCHEDULER="false",
    # never reach real voice services from tests, whatever .env holds
    MAZED_API_KEY="",
    LIVEKIT_URL="",
    LIVEKIT_API_KEY="",
    LIVEKIT_API_SECRET="",
    # nor the real chain
    FUJI_PRIVATE_KEY="",
    FUJI_REGISTRY_ADDRESS="",
    FUJI_REGISTRY_BLOCK="0",
)


def _ensure_test_database() -> None:
    base, _, name = TEST_DB_URL.rpartition("/")
    with psycopg.connect(f"{base}/postgres", autocommit=True) as conn:
        exists = conn.execute("select 1 from pg_database where datname = %s", (name,)).fetchone()
        if not exists:
            conn.execute(f'create database "{name}"')


_ensure_test_database()


@pytest.fixture(scope="session")
async def app():
    from asgi_lifespan import LifespanManager

    from app.main import app as fastapi_app

    async with LifespanManager(fastapi_app):
        yield fastapi_app


@pytest.fixture
async def client(app):
    import httpx

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


@pytest.fixture
def admin_headers():
    return {"X-Admin-Token": ADMIN_TOKEN}


@pytest.fixture(autouse=True)
async def clean_db(app):
    from app import db

    async with db.pool.connection() as conn:
        await db.reset_data(conn)
    yield


@pytest.fixture
async def conn(app):
    from app import db

    async with db.pool.connection() as c:
        yield c
