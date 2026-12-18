from typing import Annotated, Literal
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest
from pydantic import BaseModel, ConfigDict
from pydantic_ai import BoolCriteria

from app.schemas.jev import FieldRoute, JevDecision
from app.services.jev_service import is_configured, jev_service
from app.utils.exceptions import FeatureDisabledException


class Triage(BaseModel):
    model_config = ConfigDict(use_attribute_docstrings=True)
    continue_run: Annotated[
        bool,
        BoolCriteria(true="The dweller can keep going safely.", false="The dweller should return now."),
    ]
    """Should the dweller continue exploring?"""
    risk: Literal["low", "medium", "high"]
    """How risky is continuing?"""


def _fake_agent(result: object) -> MagicMock:
    agent = MagicMock()
    agent.run = AsyncMock(return_value=result)
    return agent


def _run_result(
    output: BaseModel,
    confidence: dict[str, float],
    model_name: str,
    probabilities: object | None = None,
) -> MagicMock:
    result = MagicMock()
    result.output = output
    result.response.provider_details = {"confidence": confidence}
    if probabilities is not None:
        result.response.provider_details["probabilities"] = probabilities
    result.response.model_name = model_name
    return result


async def test_decide_returns_typed_output_and_confidence(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.services.jev_service.is_configured", lambda: True)
    expected = Triage(continue_run=False, risk="high")
    result = _run_result(expected, {"continue_run": 0.84, "risk": 0.98}, "jev-1.13.0")
    with patch.object(jev_service, "_build_agent", return_value=_fake_agent(result)):
        decision = await jev_service.decide("low health, no supplies", Triage)
    assert isinstance(decision, JevDecision)
    assert decision.output == expected
    assert decision.confidence_for("risk") == 0.98
    assert decision.model_name == "jev-1.13.0"


async def test_decide_missing_confidence_field_reads_zero(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.services.jev_service.is_configured", lambda: True)
    result = _run_result(Triage(continue_run=True, risk="low"), {}, "jev-1.13.0")
    with patch.object(jev_service, "_build_agent", return_value=_fake_agent(result)):
        decision = await jev_service.decide("all good", Triage)
    assert decision.confidence_for("continue_run") == 0.0


async def test_decide_carries_pick_one_probabilities(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.services.jev_service.is_configured", lambda: True)
    probabilities = {"risk": {"low": 0.05, "medium": 0.2, "high": 0.75}}
    result = _run_result(Triage(continue_run=True, risk="high"), {"risk": 0.9}, "jev-1.13.0", probabilities)
    with patch.object(jev_service, "_build_agent", return_value=_fake_agent(result)):
        decision = await jev_service.decide("state", Triage)
    assert decision.probabilities == probabilities


async def test_decide_drops_malformed_probabilities(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.services.jev_service.is_configured", lambda: True)
    for malformed in ("not-a-dict", ["x"], {"risk": "bad"}, {"risk": {"high": "0.9"}}, {"risk": {}}):
        result = _run_result(Triage(continue_run=True, risk="high"), {}, "jev-1.13.0", malformed)
        with patch.object(jev_service, "_build_agent", return_value=_fake_agent(result)):
            decision = await jev_service.decide("state", Triage)
        assert decision.probabilities == {}


def _route_decision(
    probabilities: dict[str, dict[str, float]], *, pick: Literal["low", "medium", "high"] = "high"
) -> JevDecision[Triage]:
    return JevDecision(
        output=Triage(continue_run=True, risk=pick),
        confidence={},
        probabilities=probabilities,
        model_name="jev-1.13.0",
    )


def test_route_confident_at_threshold_has_no_offers() -> None:
    decision = _route_decision({"risk": {"low": 0.2, "medium": 0.0, "high": 0.8}})
    route = decision.route("risk", threshold=0.8, minimum=0.1)
    assert route == FieldRoute(pick="high", probability=0.8, confident=True, offered=[])


def test_route_unsure_lists_options_above_minimum_sorted_descending() -> None:
    decision = _route_decision({"risk": {"low": 0.15, "medium": 0.4, "high": 0.45}})
    route = decision.route("risk", threshold=0.8, minimum=0.2)
    assert route.confident is False
    assert route.pick == "high"
    assert route.probability == 0.45
    assert route.offered == ["high", "medium"]


def test_route_uses_output_pick_when_reported_and_falls_back_to_argmax() -> None:
    decision = _route_decision({"risk": {"low": 0.1, "medium": 0.55, "high": 0.35}}, pick="medium")
    assert decision.route("risk", threshold=0.8, minimum=0.1).pick == "medium"
    unmatched = _route_decision({"risk": {"medium": 0.6, "high": 0.35}}, pick="low")
    assert unmatched.route("risk", threshold=0.8, minimum=0.1).pick == "medium"


def test_route_missing_or_empty_probabilities_is_unsure_with_nothing_offered() -> None:
    expected = FieldRoute(pick=None, probability=0.0, confident=False, offered=[])
    for decision in (_route_decision({}), _route_decision({"risk": {}})):
        assert decision.route("risk", threshold=0.8, minimum=0.1) == expected


async def test_decide_raises_when_not_configured(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.services.jev_service.is_configured", lambda: False)
    with pytest.raises(FeatureDisabledException):
        await jev_service.decide("anything", Triage)


def test_is_configured_requires_both_flag_and_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.services.jev_service.settings.JEV_ENABLED", True)
    monkeypatch.setattr("app.services.jev_service.settings.TYPESAFE_API_KEY", "k")
    assert is_configured() is True
    monkeypatch.setattr("app.services.jev_service.settings.JEV_ENABLED", False)
    assert is_configured() is False


def test_built_agent_reads_the_key_from_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    """The provider must be built from settings.TYPESAFE_API_KEY, not the process env.
    The spent-by-name path Agent(typesafe:...) reads the OS environment; settings loads
    .env, so that path has no key and fails auth in-app. Assert the provider is
    constructed with the settings value while the env var is absent.
    """
    pytest.importorskip("typesafe_sdk", reason="requires the typesafe test dependency group")
    from pydantic_ai.providers.typesafe import TypeSafeProvider

    monkeypatch.delenv("TYPESAFE_API_KEY", raising=False)
    monkeypatch.setattr("app.services.jev_service.settings.TYPESAFE_API_KEY", "settings-only-key")
    real_provider = TypeSafeProvider

    class SpyProvider(real_provider):  # type: ignore[misc, valid-type]
        seen_key: str | None = None

        def __init__(self, *, api_key: str | None = None, **kwargs) -> None:
            SpyProvider.seen_key = api_key
            super().__init__(api_key=api_key, **kwargs)

    monkeypatch.setattr("pydantic_ai.providers.typesafe.TypeSafeProvider", SpyProvider)
    jev_service._build_agent(Triage, instructions=None, model=None)
    assert SpyProvider.seen_key == "settings-only-key"


def test_agent_carries_the_decision_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    """decide() bounds the call: a hanging provider must raise, not hold the caller's transaction."""
    import asyncio

    monkeypatch.setattr("app.services.jev_service.is_configured", lambda: True)
    monkeypatch.setattr("app.services.jev_service.settings.JEV_TIMEOUT_SECONDS", 0.01)

    class HangingAgent:
        async def run(self, *_args, **_kwargs):
            await asyncio.sleep(5)

    with patch.object(jev_service, "_build_agent", return_value=HangingAgent()), pytest.raises(TimeoutError):
        asyncio.run(jev_service.decide("anything", Triage))


async def test_record_usage_tags_the_callers_operation(async_session) -> None:
    """One Jev use case must be visible on its own in AI usage stats, not merged into jev_decision."""
    from sqlalchemy import select

    from app.models.llm_interaction import LLMInteraction

    decision = JevDecision(
        output=Triage(continue_run=True, risk="low"),
        confidence={"continue_run": 0.9},
        model_name="jev-1.13.0",
        total_tokens=5,
    )
    user_id = uuid4()
    await jev_service.record_usage(
        async_session, user_id, decision, output_type_name="Triage", usage="jev_profile_screen"
    )
    await async_session.commit()

    row = (await async_session.execute(select(LLMInteraction).where(LLMInteraction.user_id == user_id))).scalar_one()
    assert row.usage == "jev_profile_screen"


async def test_record_usage_swallows_a_failed_write(async_session) -> None:
    """A real flush failure must not raise and must leave the session usable."""
    from sqlalchemy import text

    from app.crud.llm_interaction import llm_interaction as llm_interaction_crud
    from app.models.llm_interaction import LLMInteraction

    decision = JevDecision(
        output=Triage(continue_run=True, risk="low"),
        confidence={"continue_run": 0.9},
        model_name="jev-1.13.0",
        total_tokens=5,
    )
    sentinel = LLMInteraction(usage="sentinel")
    async_session.add(sentinel)
    await async_session.flush()

    async def duplicate_key(db_session, obj_in):
        db_session.add(LLMInteraction(id=sentinel.id, usage="dup"))
        await db_session.flush()

    with patch.object(llm_interaction_crud, "create", new=duplicate_key):
        await jev_service.record_usage(async_session, uuid4(), decision, output_type_name="Triage")
    assert (await async_session.execute(text("SELECT 1"))).scalar_one() == 1
