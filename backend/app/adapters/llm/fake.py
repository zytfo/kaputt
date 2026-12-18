"""Deterministic offline provider: keyword rules, zero latency. Used in tests and as last fallback."""

from typing import Any

from pydantic import BaseModel

from ...models import Classification, Guesses, VerifyJudgement

RULES = [
    (("bin", "trash", "litter", "garbage", "rubbish"), "waste", "Broken bin"),
    (("pothole", "road", "pavement", "sidewalk", "sign"), "road", "Road damage"),
    (("light", "lamp", "lantern"), "lighting", "Street light out"),
    (("bench", "park", "playground", "tree"), "park", "Park damage"),
]
NOT_AN_ISSUE = ("selfie", "nothing", "cat", "food")
DANGEROUS = ("cable", "wire", "manhole")


class FakeProvider:
    name = "fake"

    async def complete_json(
        self, *, system: str, user: str, images: list[bytes], schema: type[BaseModel]
    ) -> dict[str, Any]:
        text = user.lower()
        if schema is VerifyJudgement:
            fixed = "still broken" not in text
            return {"fixed": fixed, "reason": "Looks fixed." if fixed else "The problem is still visible."}
        if schema is Classification:
            return self._classify(text)
        if schema is Guesses:  # one choice per matching keyword rule, in rule order
            if any(w in text for w in NOT_AN_ISSUE):
                return {"dangerous": False, "choices": []}
            choices = [{"title": t, "category": c} for words, c, t in RULES if any(w in text for w in words)]
            return {"dangerous": any(w in text for w in DANGEROUS),
                    "choices": choices or [{"title": "City issue", "category": "other"}]}
        raise NotImplementedError(f"fake provider has no answer for {schema.__name__}")

    def _classify(self, text: str) -> dict[str, Any]:
        dangerous = any(w in text for w in DANGEROUS)
        category, title = "other", "City issue"
        for words, cat, t in RULES:
            if any(w in text for w in words):
                category, title = cat, t
                break
        if dangerous and category == "other":
            category, title = "road", "Dangerous hazard"
        return {
            "is_valid_issue": not any(w in text for w in NOT_AN_ISSUE),
            "category": category,
            "severity": "urgent" if dangerous else "medium",
            "title": title,
            "description_ai": f"{title}: {text[:120]}",
            "is_dangerous": dangerous,
        }

    async def complete_text(self, *, system: str, user: str) -> str:
        return (
            "Sehr geehrte Damen und Herren,\n\nwir melden folgendes Problem:\n"
            f"{user[:400]}\n\nMit freundlichen Grüßen\nKaputt"
        )
