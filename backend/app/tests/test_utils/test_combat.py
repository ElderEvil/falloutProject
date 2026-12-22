"""Weapon damage helpers: fists, the bonus-free average and the bonus-scaled attack power."""

from types import SimpleNamespace

import pytest

from app.core.enums import SPECIAL_STATS
from app.core.game_config import game_config
from app.options.factions import FactionOption, perks_for_faction
from app.options.identity_modifiers import weapon_damage_pct
from app.options.races import melee_damage_pct_for
from app.utils.combat import attack_power, combat_power, weapon_average_damage


def _weapon(weapon_type: str = "energy", damage_min: int = 10, damage_max: int = 20) -> SimpleNamespace:
    return SimpleNamespace(weapon_type=SimpleNamespace(value=weapon_type), damage_min=damage_min, damage_max=damage_max)


def _dweller(
    *,
    faction: str | None = "brotherhood_of_steel",
    weapon: SimpleNamespace | None = None,
    strength: int = 5,
    race: str | None = None,
    state: str | None = None,
    level: int = 1,
):
    attrs: dict[str, str] = {}
    if faction:
        attrs["faction"] = faction
    if race:
        attrs["race"] = race
    if state:
        attrs["state_of_being"] = state
    dweller = SimpleNamespace(visual_attributes=attrs, happiness=50, level=level, weapon=weapon)
    for stat in SPECIAL_STATS:
        setattr(dweller, stat, 5)
    dweller.strength = strength
    return dweller


@pytest.fixture(autouse=True)
def _faction_mechanics_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(game_config.features, "faction_mechanics", True)


def test_attack_power_applies_the_weapon_bonus_the_average_damage_leaves_out() -> None:
    # Brotherhood of Steel: +15% energy weapon damage.
    dweller = _dweller(weapon=_weapon())

    assert weapon_average_damage(dweller.weapon) == 15.0
    assert attack_power(dweller, apply_bonus=False) == 15.0
    assert attack_power(dweller) == pytest.approx(15.0 * 1.15)


def test_equipped_weapon_ignores_the_unarmed_knob(monkeypatch: pytest.MonkeyPatch) -> None:
    """The knob is for fists only; an armed dweller keeps its weapon's average damage."""
    monkeypatch.setattr(game_config.combat, "unarmed_damage_per_strength", 10.0)
    dweller = _dweller(weapon=_weapon(damage_min=10, damage_max=20))

    assert attack_power(dweller, apply_bonus=False) == 15.0


def test_unarmed_attack_power_is_strength_times_the_knob() -> None:
    human = _dweller(weapon=None, faction=None, strength=5)

    assert attack_power(human) == pytest.approx(5 * game_config.combat.unarmed_damage_per_strength)
    assert attack_power(human, apply_bonus=False) == pytest.approx(5 * game_config.combat.unarmed_damage_per_strength)


def test_unarmed_knob_scales_the_fists(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(game_config.combat, "unarmed_damage_per_strength", 2.0)
    human = _dweller(weapon=None, faction=None, strength=5)

    assert attack_power(human) == pytest.approx(10.0)


def test_zero_knob_means_no_unarmed_damage(monkeypatch: pytest.MonkeyPatch) -> None:
    """Failure mode: a zeroed knob turns fists off instead of leaving a phantom hit."""
    monkeypatch.setattr(game_config.combat, "unarmed_damage_per_strength", 0.0)

    assert attack_power(_dweller(weapon=None, faction=None, strength=6)) == 0.0


def test_zero_strength_is_floored_at_one_so_fists_still_land() -> None:
    """``effective_stat`` floors at 1, so a stored STR 0 body swings for one point per knob."""
    assert attack_power(_dweller(weapon=None, faction=None, strength=0)) == pytest.approx(
        game_config.combat.unarmed_damage_per_strength
    )


def test_behemoth_fists_double_a_same_strength_human() -> None:
    human = _dweller(weapon=None, faction=None, strength=5)  # effective 5
    # STR 0 + 3 racial + 2 behemoth state = 5 effective, with the +100% melee body bonus on top.
    behemoth = _dweller(weapon=None, faction=None, strength=0, race="super_mutant", state="behemoth")

    assert attack_power(human) == pytest.approx(5.0)
    assert attack_power(behemoth, apply_bonus=False) == pytest.approx(5.0)
    assert attack_power(behemoth) == pytest.approx(10.0)


def test_super_mutant_fists_keep_the_race_melee_bonus() -> None:
    human = _dweller(weapon=None, faction=None, strength=5)
    mutant = _dweller(weapon=None, faction=None, strength=2, race="super_mutant", state="average")

    # 2 + 3 strength + 1 for the average mutation = 6 effective, then +50% melee.
    assert attack_power(mutant, apply_bonus=False) == pytest.approx(6.0)
    assert attack_power(mutant) == pytest.approx(9.0)
    assert attack_power(mutant) > attack_power(human)


def test_faction_melee_perk_stacks_on_a_behemoth_body_outside_the_perk_cap() -> None:
    """The perk cap guards against gear stacking; the body sits on top of it, so the perk lands."""
    behemoth = _dweller(
        weapon=None, faction=FactionOption.SUPER_MUTANT_TRIBE.value, strength=0, race="super_mutant", state="behemoth"
    )
    body_bonus = melee_damage_pct_for(behemoth)
    perk = perks_for_faction(behemoth).melee_damage_pct
    assert (body_bonus, perk) == pytest.approx((1.0, 0.15))

    assert weapon_damage_pct(behemoth, "melee") == pytest.approx(body_bonus + perk)
    assert attack_power(behemoth) == pytest.approx(5.0 * (1 + body_bonus + perk))


def test_combat_power_counts_unarmed_fists() -> None:
    human = _dweller(weapon=None, faction=None, strength=5)
    weights = game_config.combat.weapon_stat_weights["unarmed"]
    stat_power = sum(5 * weight for weight in weights.values())
    level_bonus = human.level * game_config.combat.level_bonus_multiplier

    assert combat_power(human) == pytest.approx(stat_power + 5.0 + level_bonus)


def test_behemoth_combat_power_rises_with_its_fists() -> None:
    human = _dweller(weapon=None, faction=None, strength=5)
    behemoth = _dweller(weapon=None, faction=None, strength=0, race="super_mutant", state="behemoth")

    assert combat_power(behemoth) > combat_power(human)
