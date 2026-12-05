"""Weapon damage helpers: the bonus-free average and the bonus-scaled attack power."""

from types import SimpleNamespace

import pytest

from app.core.game_config import game_config
from app.utils.combat import attack_power, weapon_average_damage


def _weapon(weapon_type: str = "energy", damage_min: int = 10, damage_max: int = 20) -> SimpleNamespace:
    return SimpleNamespace(weapon_type=SimpleNamespace(value=weapon_type), damage_min=damage_min, damage_max=damage_max)


def _dweller(*, faction: str | None = "brotherhood_of_steel", weapon: SimpleNamespace | None = None):
    attrs = {"faction": faction} if faction else {}
    return SimpleNamespace(visual_attributes=attrs, happiness=50, level=1, weapon=weapon)


@pytest.fixture(autouse=True)
def _faction_mechanics_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(game_config.features, "faction_mechanics", True)


def test_attack_power_applies_the_weapon_bonus_the_average_damage_leaves_out() -> None:
    # Brotherhood of Steel: +15% energy weapon damage.
    dweller = _dweller(weapon=_weapon())

    assert weapon_average_damage(dweller.weapon) == 15.0
    assert attack_power(dweller, apply_bonus=False) == 15.0
    assert attack_power(dweller) == pytest.approx(15.0 * 1.15)


def test_attack_power_is_zero_when_unarmed() -> None:
    dweller = _dweller(weapon=None)

    assert attack_power(dweller) == 0.0
    assert attack_power(dweller, apply_bonus=False) == 0.0
