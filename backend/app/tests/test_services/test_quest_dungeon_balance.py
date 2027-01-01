"""Dungeon difficulty: the worst luck beats an unprepared solo run, never a full party at the required level."""

import random
from uuid import uuid4

import pytest

from app.core.enums import AgeGroupEnum, GenderEnum, QuestDungeonStatus, RarityEnum
from app.models.dweller import Dweller
from app.models.vault_quest import QuestDungeonRun
from app.schemas.quest import DungeonAction
from app.services.progression.quests import dungeon
from app.utils.dwellers import level_progress
from app.utils.item_factory import build_weapon

# title -> (required level, required weapon damage), from the quest catalog
DUNGEONS = {
    "Can't Stop the Signal": (5, 3),
    "The De-Buggers": (9, 3),
    "Vault 789": (20, 9),
    "Wonders of Science": (25, 11),
    "Wonders of Nature": (35, 11),
    "Wonders of Technology": (45, 20),
}
SPECIAL = ("strength", "perception", "endurance", "charisma", "intelligence", "agility", "luck")


def _party(size: int, level: int, damage: int) -> list[Dweller]:
    health = level_progress(level)[0]
    weapon = {
        "name": "Test rifle",
        "weapon_type": "Gun",
        "weapon_subtype": "Rifle",
        "stat": "perception",
        "damage_min": damage,
        "damage_max": damage,
        "value": 1,
    }
    return [
        Dweller(
            id=uuid4(),
            first_name="Ada",
            last_name="Wells",
            gender=GenderEnum.FEMALE,
            age_group=AgeGroupEnum.ADULT,
            rarity=RarityEnum.COMMON,
            level=level,
            health=health,
            max_health=health,
            radiation=0,
            **dict.fromkeys(SPECIAL, 5),
            weapon=build_weapon(weapon, RarityEnum.COMMON),
        )
        for _ in range(size)
    ]


def _worst_run(title: str, party: list[Dweller], level: int | None, monkeypatch) -> QuestDungeonStatus:
    """Play with every answer wrong, every check failed and maximum trap damage."""
    monkeypatch.setattr(dungeon, "roll_check", lambda *_: False)
    monkeypatch.setattr(random, "randint", lambda _low, high: high)
    run = QuestDungeonRun(
        id=uuid4(),
        vault_id=uuid4(),
        quest_id=uuid4(),
        party_ids=[str(member.id) for member in party],
        rooms=[room.model_dump(mode="json", exclude_defaults=True) for room in dungeon._catalog()[title]],
        content_version=1,
        supplies={},
        room_cursor=0,
        flags={"level": level} if level else {},
    )
    for _ in range(80):
        room = dungeon.SiteRoom.model_validate(run.rooms[run.room_cursor])
        if room.node.kind == "combat" and not run.flags.get("combat"):
            dungeon._start_combat(run, room, party)
        choice = None
        if not run.flags.get("combat"):
            if room.node.kind == "trivia":
                question = room.node.trivia_questions[0]
                choice = next(o.id for o in question.options if o.id != question.correct_option_id)
            elif room.node.options:
                choice = max(room.node.options, key=lambda o: o.failure.trap_damage_max or 0).id
        action = DungeonAction(run_id=run.id, expected_room=0, expected_turn=0, action="resolve", choice_id=choice)
        status = dungeon._resolve(run, party, action)
        if status != QuestDungeonStatus.PLAYING:
            return status
    pytest.fail("The dungeon never ended")


@pytest.mark.parametrize("title", DUNGEONS)
def test_a_full_party_at_the_required_level_survives_the_worst_luck(title, monkeypatch):
    level, damage = DUNGEONS[title]
    party = _party(3, level, damage)
    assert _worst_run(title, party, level, monkeypatch) == QuestDungeonStatus.CLEARED
    lost = 1 - sum(member.health for member in party) / sum(member.max_health for member in party)
    assert 0.05 < lost < 0.6


@pytest.mark.parametrize("title", ["Vault 789", "Wonders of Nature", "Wonders of Technology"])
def test_an_unprepared_solo_run_can_be_lost(title, monkeypatch):
    level, damage = DUNGEONS[title]
    assert _worst_run(title, _party(1, level, damage), level, monkeypatch) == QuestDungeonStatus.DEFEATED


def test_a_run_saved_before_levels_keeps_its_old_difficulty(monkeypatch):
    party = _party(1, 45, 20)
    assert _worst_run("Wonders of Technology", party, None, monkeypatch) == QuestDungeonStatus.CLEARED
    assert party[0].health > party[0].max_health * 0.7
