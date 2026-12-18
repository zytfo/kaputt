from datetime import timedelta

DEPARTMENT_FOR = {"waste": "MA48", "road": "MA28", "lighting": "MA33", "park": "MA42", "other": "OPERATOR"}
DEPARTMENT_LABEL = {
    "MA48": "MA 48 (waste & street cleaning)",
    "MA28": "MA 28 (roads)",
    "MA33": "MA 33 (street lighting)",
    "MA42": "MA 42 (parks)",
    "OPERATOR": "the Kaputt operator for manual routing",
}
REMINDER_AFTER_DAYS = 2  # a reminder without reaction leads to a call this many days later


def department_for(category: str) -> str:
    return DEPARTMENT_FOR.get(category, "OPERATOR")


def sla(category: str, severity: str) -> timedelta:
    if severity == "urgent":
        return timedelta(days=1)
    return timedelta(days={"road": 2, "lighting": 3}.get(category, 7))
