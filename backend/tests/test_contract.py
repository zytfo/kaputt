"""Every implemented endpoint's real responses must match api/openapi.yaml, field for field.

The contract's schemas are tightened for the check: every listed property must be present
(nullable ones may be null) and no unlisted property may appear.
"""

import asyncio
import copy
import json
import re
import uuid

import pytest
import yaml
from jsonschema import Draft202012Validator
from referencing import Registry, Resource

from app.config import ROOT_DIR

SPEC = yaml.safe_load((ROOT_DIR / "api" / "openapi.yaml").read_text())
JPEG = b"\xff\xd8\xff" + b"c" * 100


def _flatten(schemas: dict) -> None:
    """Merge `allOf` compositions into one object, so tightening sees all their properties."""
    def merged(name):
        node = schemas[name]
        if "allOf" not in node:
            return node
        out = {"type": "object", "properties": {}, "required": []}
        for part in node["allOf"]:
            part = merged(part["$ref"].rsplit("/", 1)[1]) if "$ref" in part else part
            out["properties"].update(part.get("properties", {}))
            out["required"] += part.get("required", [])
        schemas[name] = out
        return out

    for name in list(schemas):
        merged(name)


def _tighten(node):
    if isinstance(node, dict):
        if "properties" in node:
            node.setdefault("additionalProperties", False)
            node["required"] = sorted(node["properties"])
        for v in node.values():
            _tighten(v)
    elif isinstance(node, list):
        for v in node:
            _tighten(v)


STRICT = copy.deepcopy(SPEC)
_flatten(STRICT["components"]["schemas"])
_tighten(STRICT["components"]["schemas"])
REGISTRY = Registry().with_resource("urn:kaputt", Resource.opaque(STRICT))


def _schema_for(method: str, path: str, status: int) -> dict:
    op = STRICT["paths"][path][method.lower()]
    assert str(status) in op["responses"], f"contract gap: {method} {path} does not document {status}"
    resp = op["responses"][str(status)]
    while "$ref" in resp:
        resp = STRICT["components"]["responses"][resp["$ref"].rsplit("/", 1)[1]]
    schema = copy.deepcopy(resp["content"]["application/json"]["schema"])
    _tighten(schema)
    return schema


def check(method: str, path: str, response, status: int):
    """Validate a real response against the contract entry for (method, path, status)."""
    assert response.status_code == status, (method, path, response.status_code, response.text[:300])
    schema = _schema_for(method, path, status)
    doc = json.loads(json.dumps(schema).replace('"#/components/', '"urn:kaputt#/components/'))
    errors = sorted(Draft202012Validator(doc, registry=REGISTRY).iter_errors(response.json()), key=str)
    assert not errors, f"{method} {path} {status}:\n" + "\n".join(
        f"  at {'/'.join(map(str, e.absolute_path)) or '<root>'}: {e.message[:200]}" for e in errors[:8])
    return response.json()


async def test_citizen_endpoints_match_contract(client, admin_headers):
    a, b = str(uuid.uuid4()), str(uuid.uuid4())
    loc = {"lat": "48.2167", "lng": "16.3958"}
    r = check("POST", "/api/reports", await client.post(
        "/api/reports", data={"citizen_id": a, "text": "broken bin", **loc},
        files={"photo": ("p.jpg", JPEG, "image/jpeg")}), 201)
    rid = r["report"]["id"]
    check("POST", "/api/reports", await client.post(
        "/api/reports", data={"citizen_id": b, "text": "broken bin", **loc}), 201)  # merged
    check("POST", "/api/reports", await client.post(
        "/api/reports", data={"citizen_id": a, "text": "open manhole cover", "lat": "48.25", "lng": "16.40"}), 201)
    check("POST", "/api/reports", await client.post(
        "/api/reports", data={"citizen_id": a, "text": "my cat", **loc}), 201)  # not_an_issue
    check("GET", "/api/reports", await client.get("/api/reports", params={"citizen_id": a}), 200)
    check("GET", "/api/reports/{report_id}", await client.get(f"/api/reports/{rid}"), 200)
    check("GET", "/api/map/reports", await client.get(
        "/api/map/reports", params={"bbox": "16.2,48.1,16.5,48.3"}), 200)

    # follow-ups give the report a call; resolve and verify
    await client.post("/api/admin/clock/advance", json={"days": 10}, headers=admin_headers)
    await client.post(f"/api/admin/reports/{rid}/status", json={"status": "resolved"}, headers=admin_headers)
    check("GET", "/api/reports/{report_id}", await client.get(f"/api/reports/{rid}"), 200)  # with calls
    check("POST", "/api/reports/{report_id}/verify", await client.post(
        f"/api/reports/{rid}/verify", data={"citizen_id": a, "note": "new bin"},
        files={"photo": ("after.jpg", JPEG, "image/jpeg")}), 200)


async def test_admin_endpoints_match_contract(client, admin_headers):
    h = admin_headers
    assert (await client.post("/api/admin/reset", headers=h)).status_code == 204
    q = check("GET", "/api/admin/reports", await client.get("/api/admin/reports", headers=h), 200)
    routed = next(r for r in q if r["status"] == "routed")
    other = next(r for r in q if r["department"] == "OPERATOR")
    check("POST", "/api/admin/reports/{report_id}/status", await client.post(
        f"/api/admin/reports/{routed['id']}/status", json={"status": "rejected", "reason": "Private property"},
        headers=h), 200)
    check("POST", "/api/admin/reports/{report_id}/route", await client.post(
        f"/api/admin/reports/{other['id']}/route", json={"department": "MA48"}, headers=h), 200)
    check("GET", "/api/admin/departments", await client.get("/api/admin/departments", headers=h), 200)
    check("PATCH", "/api/admin/departments/{code}", await client.patch(
        "/api/admin/departments/MA48", json={"phone": "+436601111111"}, headers=h), 200)
    check("GET", "/api/admin/events", await client.get("/api/admin/events", headers=h), 200)
    check("GET", "/api/admin/stats", await client.get("/api/admin/stats", headers=h), 200)
    check("GET", "/api/admin/clock", await client.get("/api/admin/clock", headers=h), 200)
    check("POST", "/api/admin/clock/advance", await client.post(
        "/api/admin/clock/advance", json={"days": 7}, headers=h), 200)
    check("GET", "/api/admin/providers", await client.get("/api/admin/providers", headers=h), 200)
    check("PATCH", "/api/admin/providers", await client.patch(
        "/api/admin/providers", json={"llm_text": "fake"}, headers=h), 200)
    check("GET", "/api/health", await client.get("/api/health"), 200)


async def test_error_responses_match_contract(client, admin_headers, monkeypatch):
    cid = str(uuid.uuid4())
    check("POST", "/api/reports", await client.post(
        "/api/reports", data={"citizen_id": cid, "lat": "48.2", "lng": "16.3"}), 400)
    check("POST", "/api/reports", await client.post(
        "/api/reports", data={"citizen_id": cid, "lat": "48.2", "lng": "16.3"},
        files={"photo": ("x.jpg", b"\xff\xd8\xff" + b"0" * (10 * 1024 * 1024), "image/jpeg")}), 413)
    check("GET", "/api/reports/{report_id}", await client.get("/api/reports/999999"), 404)
    rid = (await client.post("/api/reports", data={"citizen_id": cid, "text": "broken bin",
                                                   "lat": "48.2", "lng": "16.3"})).json()["report"]["id"]
    check("POST", "/api/reports/{report_id}/verify", await client.post(
        f"/api/reports/{rid}/verify", data={"citizen_id": cid}, files={"photo": ("a.jpg", JPEG, "image/jpeg")}), 409)
    check("GET", "/api/admin/stats", await client.get("/api/admin/stats"), 401)
    check("POST", "/api/admin/reports/{report_id}/status", await client.post(
        f"/api/admin/reports/{rid}/status", json={"status": "rejected"}, headers=admin_headers), 400)
    check("PATCH", "/api/admin/providers", await client.patch(
        "/api/admin/providers", json={"llm_text": "nope"}, headers=admin_headers), 400)
    check("GET", "/api/map/reports", await client.get("/api/map/reports", params={"bbox": "nonsense"}), 400)
    check("POST", "/api/admin/clock/advance", await client.post(
        "/api/admin/clock/advance", json={"days": 0}, headers=admin_headers), 400)
    check("GET", "/api/reports", await client.get("/api/reports", params={"citizen_id": "not-a-uuid"}), 400)
    check("POST", "/api/admin/reports/{report_id}/route", await client.post(
        f"/api/admin/reports/{rid}/route", json={"department": "MA99"}, headers=admin_headers), 400)
    from app.config import settings

    monkeypatch.setattr(settings, "demo_mode", False)
    check("POST", "/api/admin/reset", await client.post("/api/admin/reset", headers=admin_headers), 403)


async def test_stream_events_match_contract(app):
    from app.routes.events import event_stream
    from tests.helpers import new_report

    gen = event_stream(report_id=None, citizen_id=None)
    first = asyncio.create_task(asyncio.wait_for(gen.__anext__(), 5))
    await asyncio.sleep(0.2)
    await new_report("broken bin")
    data = json.loads((await first).split("data: ", 1)[1])
    await gen.aclose()
    schema = {"$ref": "urn:kaputt#/components/schemas/ReportEvent"}
    errors = list(Draft202012Validator(schema, registry=REGISTRY).iter_errors(data))
    assert not errors, [e.message for e in errors]
