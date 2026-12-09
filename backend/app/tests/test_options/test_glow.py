"""The glow rule: tier and ability gates, ghoul-only benefit, cap and flag parity."""

from types import SimpleNamespace
from typing import cast

import pytest

from app.core.enums import SPECIALEnum
from app.core.game_config import game_config
from app.models.dweller import Dweller
from app.models.room import Room
from app.options.glow import ambient_rads_for_room, glow_production_pct


@pytest.fixture(name="progression_on")
def progression_on_fixture(monkeypatch) -> None:
    monkeypatch.setattr(game_config.features, "state_progression", True)


def _room(tier: int = 3, ability: SPECIALEnum = SPECIALEnum.STRENGTH) -> Room:
    return cast(Room, SimpleNamespace(tier=tier, ability=ability))


def _dweller(race: str) -> Dweller:
    return cast(Dweller, SimpleNamespace(visual_attributes={"race": race}))


@pytest.mark.parametrize(("tier", "rads"), [(1, 0), (2, 3), (3, 6)])
def test_ambient_rads_follow_the_tier_table(progression_on, tier, rads) -> None:
    assert ambient_rads_for_room(_room(tier=tier)) == rads


def test_ambient_rads_are_zero_outside_strength(progression_on) -> None:
    assert ambient_rads_for_room(_room(ability=SPECIALEnum.AGILITY)) == 0


def test_flag_off_turns_ambient_and_glow_off(monkeypatch) -> None:
    monkeypatch.setattr(game_config.features, "state_progression", False)

    assert ambient_rads_for_room(_room()) == 0
    assert glow_production_pct(_room(), _dweller("ghoul")) == 0.0


def test_tier_one_post_gives_no_glow(progression_on) -> None:
    assert glow_production_pct(_room(tier=1), _dweller("ghoul")) == 0.0


def test_only_ghouls_earn_glow_even_when_other_races_are_immune(progression_on) -> None:
    room = _room()
    assert glow_production_pct(room, _dweller("ghoul")) == pytest.approx(0.18)

    for race in ("human", "super_mutant", "synth"):
        assert glow_production_pct(room, _dweller(race)) == 0.0


def test_glow_is_capped_at_the_config_ceiling(progression_on, monkeypatch) -> None:
    monkeypatch.setattr(game_config.glow, "pct_per_rad", 0.10)

    # 6 rads * 10% = 60%, capped back to the 30% default ceiling.
    assert glow_production_pct(_room(), _dweller("ghoul")) == pytest.approx(game_config.glow.pct_cap)
