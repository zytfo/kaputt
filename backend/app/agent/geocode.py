"""Addresses via OpenStreetMap Nominatim, cached in memory. GEOCODER=fake for tests/offline."""

import httpx

from ..config import settings

URL = "https://nominatim.openstreetmap.org"
HEADERS = {"User-Agent": "kaputt-hackathon/0.1"}
_reverse_cache: dict[tuple[float, float], str] = {}
_forward_cache: dict[str, tuple[float, float] | None] = {}


def fallback_address(lat: float, lng: float) -> str:
    return f"near {lat:.4f}, {lng:.4f}"


async def reverse(lat: float, lng: float) -> str:
    if settings.geocoder == "fake":
        return "Praterstraße 1, 1020 Wien"
    key = (round(lat, 4), round(lng, 4))
    if key not in _reverse_cache:
        async with httpx.AsyncClient(timeout=3, headers=HEADERS) as c:
            r = await c.get(f"{URL}/reverse", params={"format": "jsonv2", "lat": lat, "lon": lng,
                                                     "zoom": 18, "addressdetails": 1})
            r.raise_for_status()
            a = r.json().get("address", {})
        street = " ".join(x for x in (a.get("road"), a.get("house_number")) if x)
        city = " ".join(x for x in (a.get("postcode"), a.get("city") or a.get("town")) if x)
        _reverse_cache[key] = ", ".join(x for x in (street, city) if x) or fallback_address(lat, lng)
    return _reverse_cache[key]


async def forward(address: str) -> tuple[float, float] | None:
    if settings.geocoder == "fake":
        return (48.2167, 16.3958)
    if address not in _forward_cache:
        async with httpx.AsyncClient(timeout=3, headers=HEADERS) as c:
            r = await c.get(f"{URL}/search", params={"format": "jsonv2", "q": address, "limit": 1,
                                                    "countrycodes": "at"})
            r.raise_for_status()
            hits = r.json()
        _forward_cache[address] = (float(hits[0]["lat"]), float(hits[0]["lon"])) if hits else None
    return _forward_cache[address]
