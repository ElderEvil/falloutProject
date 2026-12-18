"""Incident triage service tests: probability routing, fail-open, and usage tagging."""

from contextlib import contextmanager
from typing import Literal
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest

from app.core.ai_constants import JEV_TRIAGE_OPERATION
from app.core.enums import IncidentStatus, IncidentType
from app.schemas.incident import IncidentTriage
from app.schemas.jev import JevDecision
from app.services.incident_triage_service import advise

TRIAGE = "app.services.incident_triage_service"


def _incident() -> MagicMock:
    incident = MagicMock()
    incident.id = uuid4()
    incident.vault_id = uuid4()
    incident.type = IncidentType.RAIDER_ATTACK
    incident.status = IncidentStatus.ACTIVE
    incident.difficulty = 6
    return incident


def _decision(
    probabilities: dict[str, dict[str, float]],
    *,
    pick: Literal["hold", "reinforce", "evacuate"] = "hold",
    model: str = "jev-1.13.0",
) -> JevDecision[IncidentTriage]:
    return JevDecision(
        output=IncidentTriage(action=pick),
        confidence={"action": 0.9},
        probabilities=probabilities,
        model_name=model,
    )


@contextmanager
def _jev(*, decision=None, decide=None, record=None, configured: bool = True):
    decide = decide if decide is not None else AsyncMock(return_value=decision)
    record = record if record is not None else AsyncMock()
    with (
        patch(f"{TRIAGE}.is_configured", return_value=configured),
        patch(f"{TRIAGE}.jev_service.decide", new=decide),
        patch(f"{TRIAGE}.jev_service.record_usage", new=record),
        patch(f"{TRIAGE}.dweller_crud.count_living_in_vault", new=AsyncMock(return_value=9)),
        patch(f"{TRIAGE}.incident_crud.get_active_by_vault", new=AsyncMock(return_value=[MagicMock(), MagicMock()])),
    ):
        yield decide, record


async def test_confident_pick_returns_action_and_probability() -> None:
    decision = _decision({"action": {"hold": 0.85, "reinforce": 0.1, "evacuate": 0.05}})
    with _jev(decision=decision) as (decide, _record):
        result = await advise(MagicMock(), _incident(), "Power Generator", user_id=uuid4())
    assert result is not None
    assert result.status == "confident"
    assert result.pick == "hold"
    assert result.probability == 0.85
    assert result.offered == ()
    assert result.model == "jev-1.13.0"
    state = decide.await_args.args[0]
    assert "Incident: Raider Attack" in state
    assert "Difficulty: 6" in state
    assert "Room: Power Generator" in state
    assert "Living dwellers: 9" in state
    assert "Active incidents in vault: 2" in state


async def test_unsure_pick_returns_offered_routes(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.services.incident_triage_service.settings.JEV_TRIAGE_OFFER_MIN_PROBABILITY", 0.2)
    decision = _decision({"action": {"hold": 0.4, "reinforce": 0.35, "evacuate": 0.25}}, pick="hold")
    with _jev(decision=decision):
        result = await advise(MagicMock(), _incident(), "Power Generator", user_id=uuid4())
    assert result is not None
    assert result.status == "unsure"
    assert result.pick == "hold"
    assert result.probability == 0.4
    assert result.offered == ("hold", "reinforce", "evacuate")


@pytest.mark.parametrize(
    ("configured", "decide"),
    [
        (False, AsyncMock()),
        (True, AsyncMock(side_effect=RuntimeError("provider down"))),
        (True, AsyncMock(return_value=_decision({}))),
    ],
)
async def test_not_configured_failure_or_empty_probabilities_returns_none(configured, decide) -> None:
    with _jev(configured=configured, decide=decide):
        assert await advise(MagicMock(), _incident(), "Power Generator", user_id=uuid4()) is None


async def test_records_usage_under_the_triage_operation() -> None:
    decision = _decision({"action": {"hold": 0.85, "reinforce": 0.15}})
    with _jev(decision=decision) as (_decide, record):
        await advise(MagicMock(), _incident(), "Power Generator", user_id=uuid4())
    record.assert_awaited_once()
    assert record.await_args.kwargs["usage"] == JEV_TRIAGE_OPERATION
    assert record.await_args.kwargs["output_type_name"] == "IncidentTriage"
