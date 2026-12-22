"""Quest duration helpers shared by quest reads and starts."""

from collections.abc import Sequence
from functools import lru_cache
from typing import Protocol

from app.core.config import settings
from app.core.enums import QuestType
from app.utils.encounter import EncounterProfile

STATE_QUEST_CATEGORIES = ("building", "population", "training")

QUEST_DURATION_MULTIPLIER_BY_TIER = {1: 1.0, 2: 0.9, 3: 0.8}

MAX_QUEST_DURATION_MINUTES = 240
# Weekly (``repeatable``) quests may run longer than the standard cap; every other type keeps it.
UNCAPPED_QUEST_TYPES = frozenset({QuestType.REPEATABLE})

# The trip home takes half the effective quest duration, capped so a long quest never adds more than 30 minutes of
# dead time.
QUEST_RETURN_LEG_FRACTION = 0.5
QUEST_RETURN_LEG_MAX_MINUTES = 30

DurationRange = tuple[int, int]


class QuestDurationSource(Protocol):
    """Quest row fields needed to look up its catalog duration range."""

    title: str
    duration_minutes: int


def parse_duration_range(duration_minutes: int | Sequence[int]) -> DurationRange:
    """Normalize a catalog ``duration_minutes`` value (one int or ``[min, max]``) to a pair."""
    if isinstance(duration_minutes, bool):
        raise TypeError("duration_minutes must be an integer or a [min, max] pair")
    if isinstance(duration_minutes, int):
        low = high = duration_minutes
    elif isinstance(duration_minutes, Sequence) and not isinstance(duration_minutes, (str, bytes)):
        values = list(duration_minutes)
        if len(values) != 2 or not all(isinstance(value, int) and not isinstance(value, bool) for value in values):
            raise ValueError("duration_minutes range must be a [min, max] pair of integers")
        low, high = values
    else:
        raise TypeError("duration_minutes must be an integer or a [min, max] pair")
    if low > high:
        raise ValueError("duration_minutes minimum cannot exceed its maximum")
    return (low, high)


def duration_range_midpoint(duration_range: DurationRange) -> int:
    """The neutral point of a duration range, used without party-strength mapping."""
    low, high = duration_range
    return (low + high) // 2


def max_quest_duration_minutes(quest_type: QuestType | str | None) -> int | None:
    """Cap for a quest type, or None when the type is exempt (weekly quests)."""
    value = quest_type.value if isinstance(quest_type, QuestType) else quest_type
    return None if value == QuestType.REPEATABLE.value else MAX_QUEST_DURATION_MINUTES


def resolve_quest_duration_minutes(
    duration_range: DurationRange,
    *,
    party_power: float | None = None,
    profile: EncounterProfile | None = None,
    by_party: bool = False,
) -> int:
    """Pick a point in the range: combat party strength maps required->max and complete->min.

    Without the party-strength mapping, a non-combat category, or no selected party, a range
    resolves to its midpoint. A single value always resolves to itself.
    """
    low, high = duration_range
    if low == high or not by_party or profile is None or party_power is None:
        return duration_range_midpoint(duration_range)
    if party_power >= profile.complete_power:
        return low
    if party_power <= profile.required_power:
        return high
    span = profile.complete_power - profile.required_power
    if span <= 0:
        return low
    fraction = (party_power - profile.required_power) / span
    return round(high - fraction * (high - low))


def effective_quest_duration_minutes(
    duration_minutes: int, *, office_tier: int | None = None, quest_type: QuestType | str | None = None
) -> int:
    """Apply the local test-time multiplier, cap the result (weekly exempt), then apply the office tier bonus."""
    tier_multiplier = QUEST_DURATION_MULTIPLIER_BY_TIER.get(office_tier or 0, 1.0)
    cap = max_quest_duration_minutes(quest_type)
    multiplied = max(1, round(duration_minutes * settings.QUEST_DURATION_MULTIPLIER))
    capped = multiplied if cap is None else min(cap, multiplied)
    return max(1, round(capped * tier_multiplier))


@lru_cache(maxsize=1)
def catalog_duration_ranges() -> dict[str, DurationRange]:
    """Catalog quest name -> duration range, loaded lazily so this module stays import-light."""
    from app.utils.static_data import game_data_store

    return {quest.quest_name: quest.duration_range for chain in game_data_store.quests for quest in chain.quests}


def quest_duration_range(quest: QuestDurationSource) -> DurationRange:
    """The catalog range for a quest, falling back to the row's stored single duration.

    Seeding stores the range midpoint, so a row that differs was edited by an admin: that edit wins until the
    next reseed, as it did before ranges existed.
    """
    catalog_range = catalog_duration_ranges().get(quest.title)
    if catalog_range is not None and duration_range_midpoint(catalog_range) == quest.duration_minutes:
        return catalog_range
    return parse_duration_range(quest.duration_minutes)


def quest_return_leg_minutes(duration_minutes: int) -> int:
    """Minutes a finished quest party spends travelling home: half the effective quest
    duration, capped at 30 with a one-minute floor. Input must already be multiplier-aware.
    """
    return min(QUEST_RETURN_LEG_MAX_MINUTES, max(1, round(duration_minutes * QUEST_RETURN_LEG_FRACTION)))
