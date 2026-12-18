"""Demo data: realistic reports around Vienna so the operator map is not empty."""

import random
import uuid
from datetime import timedelta

from psycopg import AsyncConnection

from . import clock, events
from .agent.route import DEPARTMENT_FOR, DEPARTMENT_LABEL

SEED = [
    # (title, category, severity, lat, lng, address, status, reporters, days_ago)
    ("Broken bin", "waste", "medium", 48.2105, 16.3700, "Stephansplatz 3, 1010 Wien", "routed", 3, 2),
    ("Overflowing bin", "waste", "medium", 48.1986, 16.3695, "Karlsplatz 1, 1040 Wien", "in_progress", 1, 5),
    ("Illegal dumping", "waste", "high", 48.2245, 16.4120, "Handelskai 94, 1200 Wien", "routed", 2, 1),
    ("Litter on sidewalk", "waste", "low", 48.1865, 16.3260, "Meidlinger Hauptstraße 12, 1120 Wien", "verified", 1, 12),
    ("Broken bin lid", "waste", "low", 48.2080, 16.3550, "Burggasse 24, 1070 Wien", "resolved", 1, 6),
    ("Pothole", "road", "high", 48.2172, 16.3950, "Praterstraße 40, 1020 Wien", "routed", 4, 3),
    ("Damaged pavement", "road", "medium", 48.2010, 16.3490, "Mariahilfer Straße 80, 1060 Wien", "in_progress", 2, 8),
    ("Missing street sign", "road", "medium", 48.2290, 16.3560, "Währinger Straße 50, 1090 Wien", "routed", 1, 4),
    ("Crack in bike lane", "road", "medium", 48.1920, 16.3820, "Wiedner Hauptstraße 60, 1040 Wien", "verified", 1, 15),
    ("Pothole near tram stop", "road", "high", 48.2400, 16.3910, "Brigittenauer Lände 10, 1200 Wien", "rejected", 1, 9),
    ("Street light out", "lighting", "medium", 48.2135, 16.3600, "Lerchenfelder Straße 30, 1080 Wien", "routed", 2, 2),
    ("Flickering lamp", "lighting", "low", 48.1890, 16.3510, "Gumpendorfer Straße 100, 1060 Wien", "routed", 1, 1),
    ("Dark underpass", "lighting", "high", 48.1850, 16.3770, "Südtiroler Platz 1, 1100 Wien", "in_progress", 3, 6),
    ("Street light out", "lighting", "medium", 48.2205, 16.3300, "Hernalser Hauptstraße 45, 1170 Wien", "verified", 1, 20),
    ("Broken bench", "park", "medium", 48.2060, 16.3610, "Volksgarten, 1010 Wien", "routed", 1, 3),
    ("Damaged playground swing", "park", "high", 48.2165, 16.3990, "Prater Hauptallee, 1020 Wien", "routed", 2, 2),
    ("Fallen branch on path", "park", "high", 48.1840, 16.3120, "Schönbrunner Schlosspark, 1130 Wien", "in_progress", 1, 4),
    ("Broken fountain", "park", "low", 48.2030, 16.3800, "Stadtpark, 1030 Wien", "resolved", 1, 10),
    ("Graffiti on bench", "park", "low", 48.2330, 16.3240, "Türkenschanzpark, 1180 Wien", "verified", 1, 18),
    ("Broken bin", "waste", "medium", 48.1960, 16.4010, "Landstraßer Hauptstraße 100, 1030 Wien", "routed", 1, 1),
    ("Pothole", "road", "medium", 48.2475, 16.4350, "Wagramer Straße 20, 1220 Wien", "routed", 1, 2),
    ("Street light out", "lighting", "medium", 48.1720, 16.3880, "Favoritenstraße 150, 1100 Wien", "routed", 2, 3),
    ("Abandoned furniture", "waste", "medium", 48.2120, 16.3410, "Thaliastraße 40, 1160 Wien", "in_progress", 1, 7),
    ("Loose paving stones", "road", "medium", 48.2095, 16.3725, "Graben 20, 1010 Wien", "routed", 1, 1),
    ("Strange smell from drain", "other", "medium", 48.2015, 16.3640, "Naschmarkt, 1060 Wien", "routed", 1, 1),
]


async def load(conn: AsyncConnection) -> None:
    now = await clock.now()
    rng = random.Random(42)
    for title, category, severity, lat, lng, address, status, reporters, days_ago in SEED:
        created = now - timedelta(days=days_ago, hours=rng.randint(0, 10))
        dept = DEPARTMENT_FOR[category]
        row = await (await conn.execute(
            """insert into reports (status, category, department, severity, location, address,
                   description_ai, title, source, reporter_count, priority, created_at, updated_at,
                   due_at, letter_de)
               values (%s, %s, %s, %s, ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography, %s, %s, %s,
                   'app', %s, %s, %s, %s, %s, %s) returning id""",
            ("routed", category, dept, severity, lng, lat, address, f"{title} at {address}.", title,
             reporters, reporters - 1, created, created,
             None if status in ("resolved", "verified", "rejected") else now + timedelta(days=rng.randint(1, 5)),
             f"Sehr geehrte Damen und Herren,\n\nan der Adresse {address}: {title}.\n\nMit freundlichen Grüßen\nKaputt"),
        )).fetchone()
        rid = row["id"]
        # walk the report through its history, so its record (and the chain) has real dates
        fixed_after = max(1, days_ago - rng.randint(0, 3))
        steps = {"in_progress": [("in_progress", 1)],
                 "resolved": [("in_progress", 1), ("resolved", fixed_after)],
                 "verified": [("in_progress", 1), ("resolved", fixed_after), ("verified", fixed_after)],
                 "rejected": [("rejected", 1)]}.get(status, [])
        for step, after in steps:
            await conn.execute("update reports set status = %s, updated_at = %s where id = %s",
                               (step, min(created + timedelta(days=after), now), rid))
        for _ in range(reporters):
            await conn.execute("insert into report_subscribers (report_id, citizen_id) values (%s, %s)",
                               (rid, str(uuid.uuid4())))
        await events.write(conn, rid, "created", "citizen", "Report received")
        await events.write(conn, rid, "routed", "agent", f"Routed to {DEPARTMENT_LABEL[dept]}",
                           {"department": dept})
        if status in ("resolved", "verified"):
            await events.write(conn, rid, "status_changed", "department", "Department marked the report resolved",
                               {"from": "routed", "to": "resolved",
                                "resolved_after_days": fixed_after})
