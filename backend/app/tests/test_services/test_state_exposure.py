"""Dose-based ghoul exposure: gates, the single roll, the reset and the immunity hole."""

import random
from types import ModuleType, SimpleNamespace
from typing import cast
from unittest.mock import MagicMock

import pytest

from app.core.game_config import game_config
from app.options.races import progression_of, state_of_being_of
from app.utils.radiation import apply_radiation_gain
from app.utils.state_exposure import ExposureResult, expose_to_dose


class _StubRandom:
    """Deterministic ``random`` stand-in; counts rolls so gated calls are provably silent."""

    def __init__(self, value: float) -> None:
        self.value = value
        self.calls = 0

    def random(self) -> float:
        self.calls += 1
        return self.value


def _rng(value: float) -> ModuleType:
    return cast(ModuleType, SimpleNamespace(random=lambda: value))


def _ghoul(*, state: str | None = "sane", progression: int | None = None, dead: bool = False) -> MagicMock:
    dweller = MagicMock()
    dweller.is_dead = dead
    attrs: dict = {"race": "ghoul"}
    if state is not None:
        attrs["state_of_being"] = state
    if progression is not None:
        attrs["progression"] = progression
    dweller.visual_attributes = attrs
    return dweller


@pytest.fixture(name="progression_on")
def progression_on_fixture(monkeypatch) -> None:
    monkeypatch.setattr(game_config.features, "state_progression", True)


def test_flag_off_leaves_the_dict_untouched_and_skips_the_roll(monkeypatch) -> None:
    monkeypatch.setattr(game_config.features, "state_progression", False)
    dweller = _ghoul()
    original = dweller.visual_attributes
    rng = _StubRandom(0.0)

    assert expose_to_dose(dweller, 30, rng=cast(ModuleType, rng)) == ExposureResult()
    assert dweller.visual_attributes is original
    assert rng.calls == 0


@pytest.mark.parametrize(("dose", "dead"), [(0, False), (-4, False), (12, True)])
def test_no_dose_or_a_dead_ghoul_is_untouched(progression_on, dose: int, dead: bool) -> None:
    dweller = _ghoul(dead=dead)
    original = dweller.visual_attributes
    rng = _StubRandom(0.0)

    assert expose_to_dose(dweller, dose, rng=cast(ModuleType, rng)) == ExposureResult()
    assert dweller.visual_attributes is original
    assert rng.calls == 0


@pytest.mark.parametrize(
    "attrs",
    [
        {"race": "human"},
        {"race": "synth", "state_of_being": "gen_1"},
        {"race": "synth", "state_of_being": "gen_3"},
        {"race": "super_mutant", "state_of_being": "mild"},
    ],
)
def test_only_ghouls_are_exposed_or_rolled(progression_on, attrs: dict) -> None:
    dweller = MagicMock()
    dweller.is_dead = False
    dweller.visual_attributes = attrs
    original = dweller.visual_attributes
    rng = _StubRandom(0.0)

    assert expose_to_dose(dweller, 12, rng=cast(ModuleType, rng)) == ExposureResult()
    assert dweller.visual_attributes is original
    assert rng.calls == 0


def test_below_the_floor_exposure_accrues_but_the_roll_is_gated(progression_on) -> None:
    dweller = _ghoul(progression=1)
    rng = _StubRandom(0.0)

    result = expose_to_dose(dweller, 4, rng=cast(ModuleType, rng))

    assert result == ExposureResult(exposed=True, promoted=False)
    assert progression_of(dweller) == 2
    assert rng.calls == 0


def test_at_or_above_the_floor_rolls_exactly_once(progression_on) -> None:
    dweller = _ghoul()
    rng = _StubRandom(1.0)

    result = expose_to_dose(dweller, 12, rng=cast(ModuleType, rng))

    assert result == ExposureResult(exposed=True, promoted=False)
    assert rng.calls == 1
    assert state_of_being_of(dweller) == "sane"


def test_a_successful_roll_promotes_one_rung_and_resets_the_same_dict(progression_on) -> None:
    dweller = _ghoul(state="sane", progression=7)
    original = dweller.visual_attributes
    rng = _StubRandom(0.0)

    result = expose_to_dose(dweller, 12, rng=cast(ModuleType, rng))

    assert result == ExposureResult(exposed=True, promoted=True)
    assert rng.calls == 1
    # One assigned dict carries both writes: the ORM sees a single new value.
    assert dweller.visual_attributes is not original
    assert dweller.visual_attributes["state_of_being"] == "wild"
    assert dweller.visual_attributes["progression"] == 0


def test_a_feral_ghoul_is_never_rolled_or_written(progression_on) -> None:
    # 0.0 would succeed if rolled: the terminal rung must not be rolled at all.
    dweller = _ghoul(state="feral", progression=9)
    original = dweller.visual_attributes
    rng = _StubRandom(0.0)

    assert expose_to_dose(dweller, 30, rng=cast(ModuleType, rng)) == ExposureResult()
    assert dweller.visual_attributes is original
    assert rng.calls == 0


def test_exposure_is_monotonic_across_calls(progression_on) -> None:
    dweller = _ghoul()
    rng = _StubRandom(1.0)

    for _ in range(3):
        expose_to_dose(dweller, 12, rng=cast(ModuleType, rng))

    assert progression_of(dweller) == 9
    assert rng.calls == 3


def test_a_bigger_dose_yields_a_bigger_delta(progression_on) -> None:
    small = _ghoul()
    large = _ghoul()

    expose_to_dose(small, 6, rng=_rng(1.0))
    expose_to_dose(large, 12, rng=_rng(1.0))

    assert progression_of(large) > progression_of(small) > 0


def _radiation_entity(race: str, state: str | None = None) -> MagicMock:
    dweller = MagicMock()
    dweller.is_dead = False
    dweller.max_health = 100
    dweller.health = 100
    dweller.radiation = 0
    dweller.outfit = None
    dweller.visual_attributes = {"race": race, **({"state_of_being": state} if state else {})}
    type(dweller).effective_max_health = property(lambda self: max(1, self.max_health - self.radiation))
    return dweller


def test_an_immune_ghoul_absorbs_nothing_yet_still_accrues_exposure(progression_on, monkeypatch) -> None:
    # The dose path runs through the real immunity reduction; the roll is pinned to a miss.
    monkeypatch.setattr(random, "random", lambda: 0.99)
    ghoul = _radiation_entity("ghoul", "sane")

    assert apply_radiation_gain(ghoul, 10) is False
    assert ghoul.radiation == 0
    assert progression_of(ghoul) == 2


def test_a_human_absorbs_radiation_without_accruing_exposure(progression_on) -> None:
    human = _radiation_entity("human")

    assert apply_radiation_gain(human, 10) is True
    assert human.radiation == 10
    assert human.visual_attributes == {"race": "human"}
