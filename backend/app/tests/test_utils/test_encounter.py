import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.core.enums import EncounterBand, RequirementType
from app.core.game_config import game_config
from app.schemas.quest import QuestJSON
from app.utils.encounter import (
    BASELINE_SPECIAL,
    band_damage,
    profile_for,
    quest_encounter_profile,
    quest_profile,
    reference_power,
)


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


def _level_gate(level: int, count: int = 1, *, mandatory: bool = True) -> SimpleNamespace:
    return SimpleNamespace(
        requirement_type=RequirementType.LEVEL,
        requirement_data={"level": level, "count": count},
        is_mandatory=mandatory,
    )


def test_danger_bands_an_open_combat_quest_on_the_quest_scale():
    # A daily open to every dweller has no level gate; its catalog danger alone must band it.
    row = game_config.exploration.dispatch.quest_danger_profiles[3]
    expected = quest_profile(row.ref_level, row.min_party)

    profile = quest_encounter_profile("combat", None, 0, [], danger=3)

    assert (profile.min_party, profile.required_power) == (expected.min_party, expected.required_power)
    assert quest_encounter_profile("combat", None, 0, []) is None
    assert quest_encounter_profile("collection", None, 0, [], danger=5) is None


def test_the_harder_of_level_gate_and_danger_wins():
    weak_gate, strong_gate = _level_gate(1), _level_gate(50, 3)
    danger = quest_encounter_profile("combat", None, 0, [], danger=2)

    assert quest_encounter_profile("combat", None, 0, [weak_gate], danger=2).required_power == danger.required_power
    assert (
        quest_encounter_profile("combat", None, 0, [strong_gate], danger=2).required_power
        == quest_profile(50, 3).required_power
    )


def test_every_daily_combat_quest_is_rated_and_harder_runs_longer():
    path = Path(__file__).parents[2] / "data" / "quests" / "daily" / "daily_pool.json"
    combat = [QuestJSON.model_validate(q) for q in json.loads(path.read_text()) if q["quest_category"] == "combat"]

    assert combat
    assert all(quest.danger is not None for quest in combat), "an unrated daily can never fail on strength"
    by_danger = sorted(combat, key=lambda quest: quest.danger)
    minutes = [quest.duration_minutes for quest in by_danger]
    assert minutes == sorted(minutes), "a harder daily must not finish sooner than an easier one"
