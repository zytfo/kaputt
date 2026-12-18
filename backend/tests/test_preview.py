"""POST /api/reports/preview: read-only guesses for a photo before the resident files it."""

import uuid

from app import db
from app.config import settings
from tests.test_contract import check
from tests.test_worker import JPEG


async def _counts():
    async with db.pool.connection() as conn:
        row = await (await conn.execute(
            """select (select count(*) from reports) r, (select count(*) from report_events) e,
                      (select count(*) from report_subscribers) s""")).fetchone()
    return dict(row), sorted(p.name for p in settings.uploads_dir.glob("*"))


def form(text=None, citizen=None):
    data = {"citizen_id": citizen or str(uuid.uuid4())}
    if text:
        data["text"] = text
    return data


async def test_health_advertises_preview(client):
    body = check("GET", "/api/health", await client.get("/api/health"), 200)
    assert body == {"ok": True, "report_preview": True}


async def test_preview_guesses_and_writes_nothing(client):
    before = await _counts()
    r = await client.post("/api/reports/preview", data=form("open manhole and an overflowing bin"),
                          files={"photo": ("a.jpg", JPEG, "image/jpeg")})
    body = check("POST", "/api/reports/preview", r, 200)
    assert body["dangerous"] is True
    assert 1 <= len(body["choices"]) <= 3
    assert {"title": "Broken bin", "department": "MA48"} in body["choices"]
    assert await _counts() == before  # no report, event, subscriber or upload


async def test_preview_empty_when_nothing_visible(client):
    r = await client.post("/api/reports/preview", data=form("a selfie"),
                          files={"photo": ("a.jpg", JPEG, "image/jpeg")})
    assert r.json() == {"dangerous": False, "choices": []}


async def test_preview_needs_a_photo(client):
    r = await client.post("/api/reports/preview", data=form("bin"))
    check("POST", "/api/reports/preview", r, 400)


async def test_preview_unavailable_without_a_model(client, monkeypatch):
    from app.adapters import llm

    async def down(**kw):
        raise llm.LlmUnavailable("down")

    monkeypatch.setattr(llm.LlmRouter, "complete_json", lambda self, **kw: down(**kw))
    r = await client.post("/api/reports/preview", data=form("bin"), files={"photo": ("a.jpg", JPEG, "image/jpeg")})
    assert check("POST", "/api/reports/preview", r, 503)["code"] == "preview_unavailable"


async def test_preview_is_rate_limited_per_citizen(client):
    me = str(uuid.uuid4())
    codes = [(await client.post("/api/reports/preview", data=form("bin", me),
                                files={"photo": ("a.jpg", JPEG, "image/jpeg")})).status_code for _ in range(11)]
    assert codes[:10] == [200] * 10
    assert check("POST", "/api/reports/preview", (await client.post(
        "/api/reports/preview", data=form("bin", me), files={"photo": ("a.jpg", JPEG, "image/jpeg")})), 429)["code"] \
        == "too_many_previews"
