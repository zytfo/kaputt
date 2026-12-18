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
    assert body["ok"] is True and body["report_preview"] is True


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


async def test_fresh_citizen_ids_hit_the_global_budget(client, monkeypatch):
    from app.routes import preview

    monkeypatch.setattr(preview, "GLOBAL_LIMIT", 5)
    monkeypatch.setattr(preview, "_global", __import__("collections").deque())
    codes = [(await client.post("/api/reports/preview", data=form("bin"),  # a new citizen_id each time
                                files={"photo": ("a.jpg", JPEG, "image/jpeg")})).status_code for _ in range(6)]
    assert codes == [200] * 5 + [429]


def test_citizen_table_has_a_hard_cap(monkeypatch):
    import uuid as u

    from app.routes import preview

    monkeypatch.setattr(preview, "MAX_TRACKED", 50)
    monkeypatch.setattr(preview, "GLOBAL_LIMIT", 10_000)
    monkeypatch.setattr(preview, "_global", __import__("collections").deque())
    monkeypatch.setattr(preview, "_recent", __import__("collections").OrderedDict())
    for _ in range(200):
        preview._throttle(str(u.uuid4()))
    assert len(preview._recent) <= 50


def test_rejected_requests_do_not_grow_the_table(monkeypatch):
    import collections
    import uuid as u

    import pytest as pt

    from app.errors import ApiError
    from app.routes import preview

    monkeypatch.setattr(preview, "MAX_TRACKED", 50)
    monkeypatch.setattr(preview, "GLOBAL_LIMIT", 1)
    monkeypatch.setattr(preview, "_global", collections.deque())
    monkeypatch.setattr(preview, "_recent", collections.OrderedDict())
    preview._throttle(str(u.uuid4()))
    for _ in range(200):  # the global budget is spent: every new id is rejected
        with pt.raises(ApiError):
            preview._throttle(str(u.uuid4()))
    assert len(preview._recent) == 1
