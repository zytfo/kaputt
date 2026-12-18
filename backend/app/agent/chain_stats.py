"""Department accountability computed from registry events alone (§9).

Anyone can repeat this from the public chain: no Kaputt database involved. A report
counts as fixed at its first `resolved` or `verified`, measured from `ReportFiled`.
"""

from statistics import median

DAY = 86_400
FIXED = ("resolved", "verified")


def compute(events: list[dict], now: int) -> list[dict]:
    reports: dict[int, dict] = {}
    for e in events:
        if e["event"] == "filed":
            reports[e["id"]] = {"department": e["department"], "filed": e["at"], "fixed": None, "rejected": False}
            continue
        r = reports.get(e["id"])
        if r is None:  # a status for a report never filed: not part of the record
            continue
        if e["status"] in FIXED and r["fixed"] is None:
            r["fixed"] = e["at"]
        elif e["status"] == "rejected":
            r["rejected"] = True
        elif r["fixed"] is not None and e["status"] in ("in_progress", "routed"):
            r["fixed"] = None  # reopened: not fixed after all

    by_dept: dict[str, list[dict]] = {}
    for r in reports.values():
        by_dept.setdefault(r["department"], []).append(r)
    rows = []
    for dept, rs in sorted(by_dept.items()):
        days = [(r["fixed"] - r["filed"]) / DAY for r in rs if r["fixed"] is not None]
        open_ = [r for r in rs if r["fixed"] is None and not r["rejected"]]
        rows.append({
            "department": dept,
            "reports": len(rs),
            "fixed": len(days),
            "open": len(open_),
            "rejected": sum(r["rejected"] for r in rs),
            "avg_days_to_fix": round(sum(days) / len(days), 1) if days else None,
            "median_days_to_fix": round(median(days), 1) if days else None,
            "oldest_open_days": round(max((now - r["filed"]) / DAY for r in open_), 1) if open_ else None,
        })
    return rows
