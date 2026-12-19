"""Contentment targets: the happiness a dweller settles at should be predictable from the design table."""

from __future__ import annotations

import pytest

from app.core.game_config import game_config
from app.utils.happiness import (
    HAPPINESS_FLOOR,
    HAPPINESS_NEUTRAL,
    RESOURCE_CRITICAL,
    RESOURCE_LOW,
    RESOURCE_OK,
    DwellerSituation,
    advance_happiness,
    clamp_happiness,
    contentment_target,
    drift_share,
    drift_toward_target,
    production_efficiency,
)

IDLE_IN_CORRIDOR = {
    "working": False,
    "healthy": False,
    "idle": True,
    "training": False,
    "in_living_quarters": False,
    "working_the_booth": False,
    "partner_in_room": False,
    "irradiated": False,
    "in_combat": False,
    "resource_state": RESOURCE_OK,
    "incident_count": 0,
}
DEVELOPED = {
    "working": True,
    "healthy": True,
    "idle": False,
    "training": False,
    "in_living_quarters": True,
    "working_the_booth": False,
    "partner_in_room": True,
    "irradiated": False,
    "in_combat": False,
    "resource_state": RESOURCE_OK,
    "incident_count": 0,
}


def situation(**changes) -> DwellerSituation:
    return DwellerSituation(**(IDLE_IN_CORRIDOR | changes))


@pytest.mark.parametrize(
    ("name", "changes", "expected"),
    [
        ("idle in a corridor", {}, 30.0),
        ("idle in living quarters", {"in_living_quarters": True}, 40.0),
        ("basic healthy worker", {"working": True, "healthy": True, "idle": False}, 65.0),
        ("developed dweller", DEVELOPED, 85.0),
        ("developed dweller with the studio on air", DEVELOPED | {"radio_on_air": True}, 92.0),
        ("developed dweller mid-incident", DEVELOPED | {"incident_count": 1}, 70.0),
        ("developed dweller during a shortage", DEVELOPED | {"resource_state": RESOURCE_LOW}, 55.0),
        (
            "DJ working the booth",
            {"working": True, "healthy": True, "idle": False, "working_the_booth": True, "radio_on_air": True},
            82.0,
        ),
    ],
)
def test_target_matches_the_design_table(name: str, changes: dict, expected: float) -> None:
    target, _parts = contentment_target(situation(**changes))
    assert target == pytest.approx(expected), name


@pytest.mark.parametrize(("value", "expected"), [(0, HAPPINESS_FLOOR), (9.9, HAPPINESS_FLOOR), (55, 55), (150, 100)])
def test_clamp_happiness_matches_the_tick_bounds(value: float, expected: float) -> None:
    assert clamp_happiness(value) == expected


def test_parts_add_up_to_the_target() -> None:
    target, parts = contentment_target(situation(**DEVELOPED | {"incident_count": 1}))
    assert sum(parts.values()) == pytest.approx(target)
    assert parts["Incidents"] == pytest.approx(game_config.happiness.target_incident)


def test_broadcast_lifts_the_target_once_whatever_the_rate() -> None:
    quiet = contentment_target(situation(**DEVELOPED))[1]
    on_air = contentment_target(situation(**DEVELOPED | {"radio_on_air": True, "radio_happiness_rate": 1.5}))[1]
    rate_only = contentment_target(situation(**DEVELOPED | {"radio_happiness_rate": 1.5}))[1]
    capped_to_zero = contentment_target(situation(**DEVELOPED | {"radio_on_air": True}))[1]
    assert "Radio broadcast" not in quiet
    assert "Radio broadcast" not in rate_only
    assert capped_to_zero["Radio broadcast"] == pytest.approx(game_config.happiness.target_radio_broadcast)
    assert on_air["Radio broadcast"] == pytest.approx(game_config.happiness.target_radio_broadcast)


@pytest.mark.parametrize(("rank", "expected"), [(1, -5.0), (2, -10.0), (3, -15.0)])
def test_discomfort_scales_with_severity(rank: int, expected: float) -> None:
    _target, parts = contentment_target(situation(**DEVELOPED | {"discomfort_rank": rank}))
    assert parts["Coworker discomfort"] == pytest.approx(expected)


@pytest.mark.parametrize(("happiness", "expected"), [(0, 0.75), (25, 0.875), (50, 1.0), (75, 1.125), (100, 1.25)])
def test_production_efficiency_is_neutral_at_the_starting_happiness(happiness: int, expected: float) -> None:
    assert production_efficiency(happiness) == pytest.approx(expected)


def test_production_efficiency_can_be_switched_off(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(game_config.resource, "happiness_output_per_point", 0.0)
    assert production_efficiency(0) == 1.0
    assert production_efficiency(100) == 1.0


def test_production_efficiency_is_clamped(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(game_config.resource, "happiness_output_per_point", 0.02)
    assert production_efficiency(0) == pytest.approx(0.5)
    assert production_efficiency(100) == pytest.approx(1.5)


def test_drift_share_compounds_and_never_overshoots() -> None:
    assert drift_share(1.0) == pytest.approx(game_config.happiness.target_drift)
    assert drift_share(0.0) == 0.0
    # An hour of 60-second ticks closes nearly the whole gap, and any longer window still stays inside 0..1.
    assert drift_share(60.0) > 0.95
    assert 0.0 <= drift_share(600.0) <= 1.0


def test_crisis_reaches_the_despair_band() -> None:
    target, _parts = contentment_target(situation(incident_count=1, resource_state=RESOURCE_LOW))
    assert target <= game_config.exit_request.despair_happiness + 15


def test_target_never_drops_below_the_floor() -> None:
    target, parts = contentment_target(situation(incident_count=3, resource_state=RESOURCE_CRITICAL, in_combat=True))
    assert target == HAPPINESS_FLOOR
    # The clamp is named, so the parts still add up to the target the panel reports.
    assert "Floor" in parts
    assert sum(parts.values()) == pytest.approx(target)


@pytest.mark.parametrize("minutes", [60, 7.5])
def test_catch_up_composes_drift_and_top_up_minute_by_minute(minutes: float) -> None:
    stepped = 50.0
    whole = int(minutes)
    for _ in range(whole):
        stepped = advance_happiness(stepped, 37.0, 1.0, radio_rate=1.2)
    if minutes > whole:
        stepped = advance_happiness(stepped, 37.0, minutes - whole, radio_rate=1.2)
    assert advance_happiness(50.0, 37.0, minutes, radio_rate=1.2) == pytest.approx(stepped)


def test_catch_up_without_radio_keeps_closed_form_drift() -> None:
    assert advance_happiness(50.0, 80.0, 90.0) == pytest.approx(drift_toward_target(50.0, 80.0, 90.0))
