async def test_health(client):
    r = await client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["ok"] is True


async def test_admin_requires_token(client):
    r = await client.get("/api/admin/clock")
    assert r.status_code == 401
    assert r.json() == {"detail": "unauthorized", "code": "unauthorized"}


async def test_admin_rejects_wrong_token(client):
    r = await client.get("/api/admin/clock", headers={"X-Admin-Token": "nope"})
    assert r.status_code == 401


async def test_admin_with_token(client, admin_headers):
    r = await client.get("/api/admin/clock", headers=admin_headers)
    assert r.status_code == 200


async def test_admin_closed_when_token_is_default(client, monkeypatch):
    from app.config import settings

    for unsafe in ("change-me", "", "short"):
        monkeypatch.setattr(settings, "admin_token", unsafe)
        r = await client.get("/api/admin/clock", headers={"X-Admin-Token": unsafe})
        assert r.status_code == 503
        assert r.json()["code"] == "admin_token_not_configured"
