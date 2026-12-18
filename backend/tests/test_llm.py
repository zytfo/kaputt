import pytest

from app.adapters.llm import LlmRouter, LlmUnavailable
from app.adapters.llm.fake import FakeProvider
from app.models import Classification, VerifyJudgement


class AlwaysInvalid:
    name = "broken"

    def __init__(self):
        self.calls = 0

    async def complete_json(self, *, system, user, images, schema):
        self.calls += 1
        return {"category": "not-a-category"}

    async def complete_text(self, *, system, user):
        raise RuntimeError("down")


async def classify(router, text):
    return await router.complete_json(system="", user=text, images=[], schema=Classification)


@pytest.mark.parametrize(
    "text,category",
    [("broken bin, trash everywhere", "waste"), ("big pothole on the road", "road"),
     ("street light is out", "lighting"), ("broken bench in the park", "park")],
)
async def test_fake_classifies_by_keyword(text, category):
    c = await classify(LlmRouter(["fake"], providers={"fake": FakeProvider()}), text)
    assert c.category == category and c.is_valid_issue and not c.is_dangerous


async def test_fake_flags_not_an_issue_and_danger():
    router = LlmRouter(["fake"], providers={"fake": FakeProvider()})
    assert (await classify(router, "selfie")).is_valid_issue is False
    danger = await classify(router, "cable hanging down")
    assert danger.is_dangerous and danger.severity == "urgent"


async def test_fake_verify():
    router = LlmRouter(["fake"], providers={"fake": FakeProvider()})
    ok = await router.complete_json(system="", user="new bin installed", images=[], schema=VerifyJudgement)
    bad = await router.complete_json(system="", user="still broken", images=[], schema=VerifyJudgement)
    assert ok.fixed is True and bad.fixed is False


async def test_fallback_on_invalid_json_after_one_retry():
    broken = AlwaysInvalid()
    router = LlmRouter(["broken", "fake"], providers={"broken": broken, "fake": FakeProvider()})
    c = await classify(router, "pothole")
    assert c.category == "road"
    assert broken.calls == 2  # first try + one retry
    assert router.last_errors == ["broken: validation"]


async def test_text_fallback_on_provider_error():
    router = LlmRouter(["broken", "fake"], providers={"broken": AlwaysInvalid(), "fake": FakeProvider()})
    assert await router.complete_text(system="", user="hello")
    assert router.last_errors == ["broken: error"]


async def test_all_fail_raises():
    router = LlmRouter(["broken"], providers={"broken": AlwaysInvalid()})
    with pytest.raises(LlmUnavailable):
        await classify(router, "x")


async def test_unconfigured_providers_are_skipped():
    router = LlmRouter(["anthropic", "fake"], providers={"fake": FakeProvider()})
    assert (await classify(router, "broken bin")).category == "waste"


def test_fake_not_registered_unless_configured(monkeypatch):
    from app.adapters import llm
    from app.config import settings

    for key, value in {"llm_vision": "anthropic", "llm_text": "anthropic", "llm_fallback": "anthropic,grok",
                       "anthropic_api_key": "", "xai_api_key": ""}.items():
        monkeypatch.setattr(settings, key, value)
    assert "fake" not in llm.configured_providers()


def test_fake_registered_when_named(monkeypatch):
    from app.adapters import llm
    from app.config import settings

    monkeypatch.setattr(settings, "llm_fallback", "anthropic,fake")
    assert "fake" in llm.configured_providers()
