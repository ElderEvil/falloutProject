import pytest

from app.core.enums import EncounterBand
from app.core.game_config import game_config
from app.utils.encounter import BASELINE_SPECIAL, band_damage, profile_for, reference_power


def _baseline_body_power() -> float:
    """Stat power plus fists for one base-SPECIAL, unarmed dweller, before any level bonus."""
    weights = game_config.combat.weapon_stat_weights["unarmed"]
    return sum(BASELINE_SPECIAL * weight for weight in weights.values()) + (
        BASELINE_SPECIAL * game_config.combat.unarmed_damage_per_strength
    )


def test_reference_power_is_base_special_unarmed():
    body = _baseline_body_power()
    step = game_config.combat.level_bonus_multiplier
    assert reference_power(1) == pytest.approx(body + step)
    assert reference_power(5) == pytest.approx(body + 5 * step)
    # Fists are damage on this curve; without them the reference would be a weaponless dweller.
    assert body > sum(
        BASELINE_SPECIAL * weight for weight in game_config.combat.weapon_stat_weights["unarmed"].values()
    )


def test_profile_bands_are_inclusive_at_each_threshold():
    profile = profile_for(5)
    assert (profile.min_party, profile.ref_level) == (3, 9)
    required = profile.min_party * reference_power(profile.ref_level)
    complete = required * game_config.exploration.dispatch.complete_mult
    assert profile.required_power == pytest.approx(required)
    assert profile.complete_power == pytest.approx(complete)
    assert profile.band(required - 0.1) is EncounterBand.REPELLED
    assert profile.band(required) is EncounterBand.COSTLY
    assert profile.band(complete - 0.1) is EncounterBand.COSTLY
    assert profile.band(complete) is EncounterBand.CLEAN


def test_profile_clamps_difficulty_to_one_to_five():
    assert profile_for(0).danger == 1
    assert profile_for(99).danger == 5


def test_band_damage_is_each_members_own_share():
    assert band_damage(100, EncounterBand.CLEAN) == 0
    assert band_damage(100, EncounterBand.COSTLY) == 25
    assert band_damage(200, EncounterBand.COSTLY) == 50
    assert band_damage(100, EncounterBand.REPELLED) == 40


def test_dispatch_config_rejects_contract_breaking_band_tuning():
    from pydantic import ValidationError

    from app.core.game_config import DispatchConfig

    with pytest.raises(ValidationError):
        DispatchConfig(complete_mult=1.0)
    with pytest.raises(ValidationError):
        DispatchConfig(band_damage_pct={"clean": 0.0, "costly": 0.0, "repelled": 0.4})
    with pytest.raises(ValidationError):
        DispatchConfig(band_damage_pct={"costly": 0.25, "repelled": 0.4})


@pytest.mark.parametrize("difficulty", [1, 2, 3, 4, 5])
def test_each_profile_reaches_repelled_costly_and_clean(difficulty):
    profile = profile_for(difficulty)
    assert profile.band(profile.required_power - 0.01) is EncounterBand.REPELLED
    assert profile.band(profile.required_power) is EncounterBand.COSTLY
    assert profile.band(profile.complete_power) is EncounterBand.CLEAN


def test_quest_profile_uses_count_and_level():
    from app.utils.encounter import quest_profile

    profile = quest_profile(3, 2)
    required = 2 * reference_power(3)
    assert profile.min_party == 2
    assert profile.required_power == pytest.approx(required)
    assert profile.complete_power == pytest.approx(required * game_config.exploration.dispatch.complete_mult)
