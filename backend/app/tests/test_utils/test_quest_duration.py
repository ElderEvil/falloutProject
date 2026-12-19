from types import SimpleNamespace

import pytest

from app.core.enums import QuestType
from app.utils.encounter import EncounterProfile
from app.utils.quest_duration import (
    MAX_QUEST_DURATION_MINUTES,
    QUEST_RETURN_LEG_FRACTION,
    QUEST_RETURN_LEG_MAX_MINUTES,
    effective_quest_duration_minutes,
    parse_duration_range,
    quest_duration_range,
    quest_return_leg_minutes,
    resolve_quest_duration_minutes,
)


def test_return_leg_is_half_the_effective_duration() -> None:
    assert QUEST_RETURN_LEG_FRACTION == 0.5
    assert quest_return_leg_minutes(40) == 20
    assert quest_return_leg_minutes(60) == 30


def test_return_leg_is_capped_at_thirty_minutes() -> None:
    """A long quest never adds more than 30 minutes of travel time."""
    assert QUEST_RETURN_LEG_MAX_MINUTES == 30
    assert quest_return_leg_minutes(240) == 30
    assert quest_return_leg_minutes(120) == 30


def test_return_leg_has_a_one_minute_floor() -> None:
    assert quest_return_leg_minutes(1) == 1
    assert quest_return_leg_minutes(2) == 1


def test_return_leg_inherits_the_test_duration_multiplier(monkeypatch) -> None:
    from app.core.config import settings

    monkeypatch.setattr(settings, "QUEST_DURATION_MULTIPLIER", 0.2)
    effective = effective_quest_duration_minutes(240)
    assert effective == 48
    assert quest_return_leg_minutes(effective) == 24


def test_office_tier_shortens_effective_duration(monkeypatch) -> None:
    from app.core.config import settings

    monkeypatch.setattr(settings, "QUEST_DURATION_MULTIPLIER", 1.0)
    assert effective_quest_duration_minutes(60) == 60
    assert effective_quest_duration_minutes(60, office_tier=1) == 60
    assert effective_quest_duration_minutes(60, office_tier=2) == 54
    assert effective_quest_duration_minutes(60, office_tier=3) == 48
    assert effective_quest_duration_minutes(400, office_tier=3) == 192
    assert effective_quest_duration_minutes(240, office_tier=2) == 216


def test_office_tier_composes_with_the_test_duration_multiplier(monkeypatch) -> None:
    from app.core.config import settings

    monkeypatch.setattr(settings, "QUEST_DURATION_MULTIPLIER", 0.5)
    assert effective_quest_duration_minutes(60, office_tier=2) == 27
    assert effective_quest_duration_minutes(1, office_tier=3) == 1


def test_parse_duration_range_accepts_single_value_and_pair() -> None:
    assert parse_duration_range(60) == (60, 60)
    assert parse_duration_range([240, 720]) == (240, 720)
    with pytest.raises(ValueError, match="duration_minutes"):
        parse_duration_range([720, 240])
    with pytest.raises(ValueError, match="duration_minutes"):
        parse_duration_range([60])


def test_party_strength_picks_the_range_point() -> None:
    profile = EncounterProfile(danger=1, min_party=1, ref_level=1, required_power=100.0, complete_power=200.0)
    duration_range = (60, 120)

    assert resolve_quest_duration_minutes(duration_range, party_power=250, profile=profile, by_party=True) == 60
    assert resolve_quest_duration_minutes(duration_range, party_power=200, profile=profile, by_party=True) == 60
    assert resolve_quest_duration_minutes(duration_range, party_power=100, profile=profile, by_party=True) == 120
    assert resolve_quest_duration_minutes(duration_range, party_power=50, profile=profile, by_party=True) == 120
    assert resolve_quest_duration_minutes(duration_range, party_power=150, profile=profile, by_party=True) == 90
    assert resolve_quest_duration_minutes(duration_range, party_power=125, profile=profile, by_party=True) == 105


def test_range_falls_back_to_midpoint_without_party_mapping() -> None:
    profile = EncounterProfile(danger=1, min_party=1, ref_level=1, required_power=100.0, complete_power=200.0)
    assert resolve_quest_duration_minutes((45, 90)) == 67
    assert resolve_quest_duration_minutes((45, 90), party_power=500, profile=profile, by_party=False) == 67
    assert resolve_quest_duration_minutes((45, 90), party_power=500, profile=None, by_party=True) == 67
    assert resolve_quest_duration_minutes((60, 60), party_power=500, profile=profile, by_party=True) == 60


def test_cap_exempts_weekly_quests_only(monkeypatch) -> None:
    from app.core.config import settings

    monkeypatch.setattr(settings, "QUEST_DURATION_MULTIPLIER", 1.0)
    assert effective_quest_duration_minutes(720, quest_type=QuestType.REPEATABLE) == 720
    assert effective_quest_duration_minutes(720, quest_type=QuestType.REPEATABLE, office_tier=3) == 576
    assert effective_quest_duration_minutes(720, quest_type=QuestType.EVENT) == MAX_QUEST_DURATION_MINUTES
    assert effective_quest_duration_minutes(720, quest_type=QuestType.DAILY) == MAX_QUEST_DURATION_MINUTES
    assert effective_quest_duration_minutes(720) == MAX_QUEST_DURATION_MINUTES


def test_catalog_weekly_and_event_ranges_are_loaded() -> None:
    weekly = quest_duration_range(SimpleNamespace(title="Game Show Gauntlet", duration_minutes=480))
    event = quest_duration_range(SimpleNamespace(title="Who's Carving the Turkey?", duration_minutes=67))
    fallback = quest_duration_range(SimpleNamespace(title="Unknown Test Quest", duration_minutes=75))

    assert weekly == (240, 720)
    assert event == (45, 90)
    assert fallback == (75, 75)


def test_an_edited_template_duration_overrides_the_catalog_range() -> None:
    # Seeding stores the range midpoint; a row that differs was edited by an admin and wins until the next reseed.
    edited = quest_duration_range(SimpleNamespace(title="Game Show Gauntlet", duration_minutes=300))
    assert edited == (300, 300)
