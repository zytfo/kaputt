import uuid

CID = str(uuid.uuid4())
BASE = {"citizen_id": CID, "lat": "48.2167", "lng": "16.3958"}
JPEG = b"\xff\xd8\xff" + b"0" * 200


async def post_report(client, **extra):
    return await client.post("/api/reports", data={**BASE, "text": "broken bin", **extra})


async def test_post_report_multipart(client):
    r = await post_report(client)
    assert r.status_code == 201
    body = r.json()
    assert body["outcome"] == "created" and body["report"]["department"] == "MA48"


async def test_post_with_photo(client):
    r = await client.post("/api/reports", data={**BASE, "text": "broken bin"},
                          files={"photo": ("a.jpg", JPEG, "image/jpeg")})
    assert r.status_code == 201
    url = r.json()["report"]["photo_before_url"]
    assert (await client.get(url)).content == JPEG


async def test_missing_photo_and_text_400(client):
    r = await client.post("/api/reports", data=BASE)
    assert r.status_code == 400 and r.json()["code"] == "missing_input"


async def test_bad_coordinates_400(client):
    r = await client.post("/api/reports", data={**BASE, "lat": "north", "text": "bin"})
    assert r.status_code == 400 and r.json()["code"] == "invalid_input"


async def test_photo_too_large_413(client):
    big = b"\xff\xd8\xff" + b"0" * (10 * 1024 * 1024)
    r = await client.post("/api/reports", data=BASE, files={"photo": ("a.jpg", big, "image/jpeg")})
    assert r.status_code == 413 and r.json()["code"] == "too_large"


async def test_non_image_400(client):
    r = await client.post("/api/reports", data=BASE, files={"photo": ("a.jpg", b"hello", "image/jpeg")})
    assert r.status_code == 400 and r.json()["code"] == "not_an_image"


async def test_my_reports_and_detail(client):
    rid = (await post_report(client)).json()["report"]["id"]
    mine = (await client.get("/api/reports", params={"citizen_id": CID})).json()
    assert [r["id"] for r in mine] == [rid]
    other = (await client.get("/api/reports", params={"citizen_id": str(uuid.uuid4())})).json()
    assert other == []
    detail = (await client.get(f"/api/reports/{rid}")).json()
    assert detail["events"][0]["type"] == "created" and detail["calls"] == []


async def test_unknown_report_404(client):
    r = await client.get("/api/reports/999999")
    assert r.status_code == 404 and r.json()["code"] == "not_found"


async def test_map_points_bbox_and_status(client):
    await post_report(client)
    inside = (await client.get("/api/map/reports", params={"bbox": "16.30,48.18,16.45,48.25"})).json()
    outside = (await client.get("/api/map/reports", params={"bbox": "16.0,48.0,16.1,48.1"})).json()
    verified = (await client.get("/api/map/reports", params={"status": "verified"})).json()
    assert len(inside) == 1 and outside == [] and verified == []


async def test_bad_bbox_400(client):
    r = await client.get("/api/map/reports", params={"bbox": "1,2,3"})
    assert r.status_code == 400 and r.json()["code"] == "invalid_input"
