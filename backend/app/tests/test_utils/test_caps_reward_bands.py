"""Authored caps rewards stay inside the progression bands.

The bands are the curation contract: a reward may move only by an explicit decision, never by
importing a quest that pays whatever it paid in another game. Bands widen with the vault's sinks —
starter rooms cost 150-500, t3 production 9,000, a full Nuka-Cola bottler 108,000 — so income
grows while the time to afford the next project falls.
"""

import json
from pathlib import Path

import pytest

DATA = Path(__file__).resolve().parents[2] / "data"

# level floor, level ceiling, caps floor, caps ceiling
BANDS = [(1, 9, 250, 500), (10, 19, 600, 1200), (20, 29, 1200, 2500), (30, 39, 3000, 5000), (40, 99, 8000, 15000)]
# Repeatable pools cannot follow the level band: they are offered from the start and every period.
DAILY_QUEST_BAND = (300, 800)
WEEKLY_QUEST_BAND = (1000, 1500)
DAILY_OBJECTIVE_BAND = (100, 200)
WEEKLY_OBJECTIVE_BAND = (300, 800)


def _caps_total(quest: dict) -> int:
    return sum(
        int((reward.get("reward_data") or {}).get("amount") or 0)
        for reward in quest.get("quest_rewards") or []
        if "CAPS" in str(reward.get("reward_type", "")).upper()
    )


def _level(quest: dict) -> int | None:
    for requirement in quest.get("quest_requirements") or []:
        if isinstance(requirement, dict) and requirement.get("requirement_type") == "level":
            return int((requirement.get("requirement_data") or {}).get("level") or 0)
    return None


def _band_for(level: int) -> tuple[int, int]:
    for floor, ceiling, caps_floor, caps_ceiling in BANDS:
        if floor <= level <= ceiling:
            return caps_floor, caps_ceiling
    raise AssertionError(f"level {level} has no band")


def _caps_quests(directory: Path) -> list[tuple[Path, dict]]:
    found: list[tuple[Path, dict]] = []
    for path in sorted(directory.glob("*.json")):
        payload = json.loads(path.read_text(encoding="utf-8"))
        quests = payload if isinstance(payload, list) else [payload]
        found.extend((path, quest) for quest in quests if isinstance(quest, dict) and _caps_total(quest))
    return found


single_stage = _caps_quests(DATA / "quests" / "single_stage")


@pytest.mark.parametrize(("path", "quest"), single_stage, ids=[q.get("quest_name") for _p, q in single_stage])
def test_single_stage_caps_follow_the_level_band(path: Path, quest: dict) -> None:
    level = _level(quest)
    assert level is not None, f"{path.name}: a caps reward needs a level gate to be banded"
    caps_floor, caps_ceiling = _band_for(level)
    assert caps_floor <= _caps_total(quest) <= caps_ceiling, (
        f"{path.name} pays {_caps_total(quest)} at level {level}; band is {caps_floor}-{caps_ceiling}"
    )


@pytest.mark.parametrize(("path", "quest"), _caps_quests(DATA / "quests" / "daily"))
def test_daily_quest_caps_stay_in_the_repeatable_band(path: Path, quest: dict) -> None:
    assert DAILY_QUEST_BAND[0] <= _caps_total(quest) <= DAILY_QUEST_BAND[1], path.name


@pytest.mark.parametrize(("path", "quest"), _caps_quests(DATA / "quests" / "weekly"))
def test_weekly_quest_caps_stay_in_the_repeatable_band(path: Path, quest: dict) -> None:
    assert WEEKLY_QUEST_BAND[0] <= _caps_total(quest) <= WEEKLY_QUEST_BAND[1], path.name


@pytest.mark.parametrize(("path", "quest"), _caps_quests(DATA / "quests" / "events"))
def test_event_quest_caps_follow_the_level_band(path: Path, quest: dict) -> None:
    level = _level(quest)
    assert level is not None, f"{path.name}: a caps reward needs a level gate to be banded"
    caps_floor, caps_ceiling = _band_for(level)
    assert caps_floor <= _caps_total(quest) <= caps_ceiling, path.name


def _objective_caps(path: Path) -> list[tuple[str, int]]:
    """Caps rewards decoded by the production parser, so casing or unit spelling cannot slip past."""
    from app.core.enums import RewardType
    from app.services.rewards.settlement import _parse_objective_reward

    rewards: list[tuple[str, int]] = []
    for objective in json.loads(path.read_text(encoding="utf-8")):
        reward_type, data = _parse_objective_reward(str(objective["reward"]))
        if reward_type is RewardType.CAPS:
            rewards.append((path.name, int(data["amount"])))
    return rewards


def test_daily_objective_caps_are_worth_a_room() -> None:
    for source, amount in _objective_caps(DATA / "objectives" / "daily.json"):
        assert DAILY_OBJECTIVE_BAND[0] <= amount <= DAILY_OBJECTIVE_BAND[1], (
            f"{source} pays {amount}; a daily objective must buy real progress"
        )


def test_weekly_objective_caps_stay_behind_a_quest() -> None:
    for source, amount in _objective_caps(DATA / "objectives" / "weekly.json"):
        assert WEEKLY_OBJECTIVE_BAND[0] <= amount <= WEEKLY_OBJECTIVE_BAND[1], source
