import pytest
from pydantic import ValidationError

from app.core.game_config import BioConfig, ChatConfig, CombatConfig, CraftingConfig, HappinessConfig


def test_chat_config_registered_with_continuity_defaults():
    from app.core.game_config import game_config

    assert isinstance(game_config.chat, ChatConfig)
    assert game_config.chat.history_messages == 12
    assert game_config.chat.history_token_budget == 1500
    assert game_config.chat.summary_max_chars == 900
    assert game_config.chat.memory_max_per_dweller == 20
    assert game_config.chat.memory_prompt_limit == 12
    assert game_config.chat.awareness_max_lines == 8


@pytest.mark.parametrize("multiplier", [0, -1, float("inf"), float("nan")])
def test_incident_threat_health_multipliers_reject_non_positive_or_non_finite(multiplier: float):
    with pytest.raises(ValidationError):
        CombatConfig(incident_threat_health_multipliers={"raider_attack": multiplier})


def test_incident_threat_health_multipliers_accept_positive_finite_values():
    config = CombatConfig(incident_threat_health_multipliers={"raider_attack": 1.5})
    assert config.incident_threat_health_multipliers == {"raider_attack": 1.5}


def test_unarmed_weights_drop_intelligence_and_charisma():
    """A dumb mutant must not punch softer than a clever one."""
    weights = CombatConfig().weapon_stat_weights["unarmed"]
    assert "intelligence" not in weights
    assert "charisma" not in weights
    assert weights == {"strength": 0.2, "perception": 0.1, "endurance": 0.1, "agility": 0.1, "luck": 0.1}
    # Every other weapon type keeps its weights untouched.
    assert CombatConfig().weapon_stat_weights["energy"] == {
        "intelligence": 0.3,
        "perception": 0.3,
        "endurance": 0.15,
        "luck": 0.15,
    }


def test_unarmed_damage_knob_defaults_to_one_and_rejects_negative():
    assert CombatConfig().unarmed_damage_per_strength == 1.0
    assert CombatConfig(unarmed_damage_per_strength=2.5).unarmed_damage_per_strength == 2.5
    with pytest.raises(ValidationError):
        CombatConfig(unarmed_damage_per_strength=-1.0)


def test_visited_place_caps_accept_zero_and_reject_negative_counts():
    assert BioConfig(visited_by_rarity={"common": 0, "rare": 2}).max_visited("common") == 0
    with pytest.raises(ValidationError) as exc:
        BioConfig(visited_by_rarity={"common": -1})
    assert exc.value.errors()[0]["loc"] == ("visited_by_rarity", "common")


@pytest.mark.parametrize("mapping", [{-6: 0}, {6: 0}, {0: -11}, {0: 11}])
def test_sentiment_mapping_rejects_out_of_range_keys_and_values(mapping):
    with pytest.raises(ValidationError):
        HappinessConfig(sentiment_delta_mapping=mapping)


def test_sentiment_mapping_preserves_json_key_coercion_and_boundary_values(monkeypatch):
    monkeypatch.setenv("HAPPINESS_SENTIMENT_DELTA_MAPPING", '{"-5": -10, "5": 10}')
    config = HappinessConfig()
    assert config.get_happiness_delta(-5) == -10
    assert config.get_happiness_delta(5) == 10
    assert config.get_happiness_delta(0) == 0


@pytest.mark.parametrize(
    "field",
    ["caps_cost_by_rarity", "order_seconds_by_rarity", "unlock_scrap_count_by_rarity", "junk_recipe_by_rarity"],
)
@pytest.mark.parametrize("invalid_count", [-1, True, 1.5, "2"])
def test_crafting_counts_remain_strict_non_negative_integers(field, invalid_count):
    counts = {"common": invalid_count, "rare": 0, "legendary": 0}
    value = (
        {rarity: {"common": count} for rarity, count in counts.items()} if field == "junk_recipe_by_rarity" else counts
    )
    with pytest.raises(ValidationError) as exc:
        CraftingConfig(**{field: value})
    expected_loc = (field, "common", "common") if field == "junk_recipe_by_rarity" else (field, "common")
    assert exc.value.errors()[0]["loc"] == expected_loc


def test_crafting_cost_maps_preserve_case_normalization_and_zero_values():
    config = CraftingConfig(
        caps_cost_by_rarity={"COMMON": 0, "Rare": 10, "legendary": 20},
        order_seconds_by_rarity={"COMMON": 0, "Rare": 60, "legendary": 120},
        unlock_scrap_count_by_rarity={"RARE": 0},
    )
    assert config.caps_cost("common") == 0
    assert config.caps_cost("rare") == 10
    assert config.order_seconds_by_rarity["rare"] == 60
    assert config.scrap_unlock_count("rare") == 0


@pytest.mark.parametrize("field", ["caps_cost_by_rarity", "order_seconds_by_rarity"])
def test_crafting_cost_maps_still_require_all_rarities(field):
    with pytest.raises(ValidationError, match="missing rarities"):
        CraftingConfig(**{field: {"common": 0, "rare": 10}})
