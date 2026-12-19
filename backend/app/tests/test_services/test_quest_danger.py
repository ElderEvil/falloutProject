from datetime import timedelta

import pytest
from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import DwellerStatusEnum, RequirementType
from app.core.game_config import game_config
from app.crud.game_state import game_state_crud
from app.models.dweller import Dweller
from app.models.notification import Notification
from app.models.quest_requirement import QuestRequirement
from app.models.room import Room
from app.schemas.quest import QuestCreate
from app.services.progression.objectives.refresh_service import objective_periods
from app.services.progression.quests.service import quest_service
from app.services.team_service import team_service
from app.tests.factory.dwellers import create_fake_adult_dweller
from app.tests.factory.rooms import create_overseers_office
from app.utils.encounter import quest_profile
from app.utils.exceptions import ValidationException
from app.utils.quest_scene import quest_scene
from app.utils.time import utcnow

SPECIAL = ("strength", "perception", "endurance", "charisma", "intelligence", "agility", "luck")


def _quest_in(**overrides) -> QuestCreate:
    base = {
        "title": "Danger Quest",
        "short_description": "A dangerous mission",
        "long_description": "A mission that can be repelled.",
        "requirements": "One dweller",
        "rewards": "50 caps",
        "quest_category": "combat",
        "duration_minutes": 60,
    }
    return QuestCreate(**(base | overrides))


async def _started_combat_quest(async_session: AsyncSession, vault, *, special: int, level: int, **quest_overrides):
    quest = await crud.quest_crud.create(async_session, obj_in=_quest_in(**quest_overrides))
    async_session.add(
        QuestRequirement(
            quest_id=quest.id,
            requirement_type=RequirementType.LEVEL,
            requirement_data={"level": 1, "count": 1},
            is_mandatory=True,
        )
    )
    await crud.quest_crud.assign_to_vault(async_session, quest.id, vault.id, is_visible=True)
    dweller = Dweller(
        **(
            create_fake_adult_dweller()
            | dict.fromkeys(SPECIAL, special)
            | {"level": level, "health": 100, "max_health": 100, "radiation": 0}
        ),
        vault_id=vault.id,
    )
    async_session.add_all([Room(**create_overseers_office(), vault_id=vault.id), dweller])
    await async_session.commit()
    await team_service.assign_quest_team(async_session, quest.id, vault.id, [dweller.id])
    link = await quest_service.start_quest(async_session, quest.id, vault.id)
    return quest, link, dweller


async def _ready(async_session: AsyncSession, quest, link, vault) -> None:
    link.started_at = utcnow() - timedelta(minutes=61)
    link.duration_minutes = 60
    await async_session.commit()
    await quest_service.start_quest_return(async_session, quest.id, vault.id)
    await async_session.refresh(link)
    link.return_completes_at = utcnow() - timedelta(seconds=1)
    await async_session.commit()


async def _arrive(async_session: AsyncSession, quest, link, vault) -> None:
    await _ready(async_session, quest, link, vault)
    await quest_service.mark_quest_ready_to_claim(async_session, quest.id, vault.id)
    await async_session.refresh(link)


async def test_clean_party_completes_a_combat_quest(async_session: AsyncSession, vault) -> None:
    quest, link, dweller = await _started_combat_quest(async_session, vault, special=10, level=5)
    assert link.encounter_snapshot is not None
    assert link.encounter_snapshot["band"] == "clean"
    # The party outlook reads the very thresholds the start snapshot banded against.
    read = await crud.quest_crud.get_read_for_vault(async_session, quest_id=quest.id, vault_id=vault.id)
    snapshot = link.encounter_snapshot
    assert read.encounter.model_dump() == {
        key: snapshot[key] for key in ("min_party", "required_power", "complete_power")
    }

    await _arrive(async_session, quest, link, vault)
    await async_session.refresh(dweller)

    assert (link.is_reward_ready, dweller.status, dweller.health) == (True, DwellerStatusEnum.IDLE, 100)


# The reference dweller counts its fists too, so a base-SPECIAL party still lands where it did
# before: SPECIAL 5 at level 1 is power 10.0, exactly the required-power line.
@pytest.mark.parametrize(("special", "level", "band", "damage"), [(5, 1, "costly", 25), (1, 1, "repelled", 40)])
async def test_failed_combat_quest_is_retryable_and_nonlethal(
    async_session: AsyncSession, vault, special: int, level: int, band: str, damage: int
) -> None:
    quest, link, dweller = await _started_combat_quest(async_session, vault, special=special, level=level)
    assert link.encounter_snapshot is not None
    assert link.encounter_snapshot["band"] == band

    await _arrive(async_session, quest, link, vault)
    await async_session.refresh(dweller)

    assert link.is_reward_ready is False
    assert link.started_at is None
    assert link.encounter_snapshot is None
    assert (dweller.status, dweller.health, dweller.is_dead) == (DwellerStatusEnum.IDLE, 100 - damage, False)


async def test_legacy_non_combat_quest_skips_the_band(async_session: AsyncSession, vault) -> None:
    quest, link, _dweller = await _started_combat_quest(
        async_session, vault, special=1, level=1, quest_category="collection"
    )
    assert link.encounter_snapshot is None
    read = await crud.quest_crud.get_read_for_vault(async_session, quest_id=quest.id, vault_id=vault.id)
    assert read.encounter is None

    await _arrive(async_session, quest, link, vault)

    assert link.is_reward_ready is True


@pytest.mark.parametrize(("category", "special"), [("collection", 1), ("combat", 10)])
async def test_mishap_fails_any_party_without_damage(
    async_session: AsyncSession, vault, monkeypatch: pytest.MonkeyPatch, category: str, special: int
) -> None:
    """The baseline mishap can send even a clean party home empty-handed; it is rolled once, at start."""
    monkeypatch.setattr(game_config.exploration.dispatch, "quest_mishap_chance", 1.0)
    quest, link, dweller = await _started_combat_quest(
        async_session, vault, special=special, level=5, quest_category=category
    )
    assert link.encounter_snapshot is not None
    assert link.encounter_snapshot["mishap"] is True

    # Lowering the chance after the start cannot rescue the party: the roll is already stored.
    monkeypatch.setattr(game_config.exploration.dispatch, "quest_mishap_chance", 0.0)
    await _arrive(async_session, quest, link, vault)
    await async_session.refresh(dweller)

    assert (link.is_reward_ready, link.started_at, link.encounter_snapshot) == (False, None, None)
    assert (dweller.status, dweller.health) == (DwellerStatusEnum.IDLE, 100)


async def test_training_chain_never_mishaps(
    async_session: AsyncSession, vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(game_config.exploration.dispatch, "quest_mishap_chance", 1.0)
    quest, link, _dweller = await _started_combat_quest(
        async_session,
        vault,
        special=10,
        level=5,
        quest_category="collection",
        chain_id="vault_tec_training",
        chain_order=2,
    )
    assert link.encounter_snapshot is None

    await _arrive(async_session, quest, link, vault)

    assert link.is_reward_ready is True


async def test_tutorial_combat_quest_is_protected(async_session: AsyncSession, vault) -> None:
    quest, link, _dweller = await _started_combat_quest(
        async_session, vault, special=1, level=1, chain_id="vault_tec_training", chain_order=1
    )
    assert link.encounter_snapshot is None

    await _arrive(async_session, quest, link, vault)

    assert link.is_reward_ready is True


async def test_failed_arrival_cannot_apply_damage_twice(async_session: AsyncSession, vault) -> None:
    quest, link, dweller = await _started_combat_quest(async_session, vault, special=1, level=1)
    await _arrive(async_session, quest, link, vault)
    await async_session.refresh(dweller)
    assert dweller.health == 60

    with pytest.raises(ValidationException, match="must be started"):
        await quest_service.mark_quest_ready_to_claim(async_session, quest.id, vault.id)

    await async_session.refresh(dweller)
    assert dweller.health == 60


async def test_failed_arrival_rolls_back_damage_on_late_commit_failure(
    async_session: AsyncSession, vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    quest, link, dweller = await _started_combat_quest(async_session, vault, special=1, level=1)
    await _ready(async_session, quest, link, vault)
    real_commit = AsyncSession.commit
    real_flush = AsyncSession.flush

    async def fail_after_flush(self) -> None:
        await real_flush(self)
        raise RuntimeError("late failure")

    monkeypatch.setattr(AsyncSession, "commit", fail_after_flush)
    with pytest.raises(RuntimeError):
        await quest_service.mark_quest_ready_to_claim(async_session, quest.id, vault.id)
    monkeypatch.setattr(AsyncSession, "commit", real_commit)

    # The injected failure happened after the staged damage was flushed.
    await async_session.refresh(dweller)
    assert dweller.health == 60

    await async_session.rollback()
    await async_session.refresh(dweller)
    await async_session.refresh(link)
    assert dweller.health == 100
    assert link.is_reward_ready is False


async def _arrival_message(async_session: AsyncSession, vault) -> str:
    rows = (await async_session.execute(select(Notification).where(Notification.vault_id == vault.id))).scalars().all()
    [message] = [row.message for row in rows if (row.meta_data or {}).get("phase") in {"returned", "failed"}]
    return message


@pytest.mark.parametrize("mishap", [False, True])
async def test_arrival_tells_the_quest_scene(
    async_session: AsyncSession, vault, monkeypatch: pytest.MonkeyPatch, mishap: bool
) -> None:
    """The arrival toast carries the quest's scene: its setup line and the outcome that happened."""
    monkeypatch.setattr(game_config.exploration.dispatch, "quest_mishap_chance", 1.0 if mishap else 0.0)
    quest, link, _dweller = await _started_combat_quest(async_session, vault, special=10, level=5)

    await _arrive(async_session, quest, link, vault)
    message = await _arrival_message(async_session, vault)

    assert quest_scene(quest.id, "combat", success=not mishap) in message
    assert "repelled" not in message


async def test_outlook_party_floor_counts_every_mandatory_gate(async_session: AsyncSession, vault) -> None:
    # Start refuses a party short of any mandatory count, so the outlook's floor must not undercount it.
    quest = await crud.quest_crud.create(async_session, obj_in=_quest_in())
    gates = [
        (RequirementType.LEVEL, {"level": 4, "count": 2}, True),
        (RequirementType.LEVEL, {"level": 1, "count": 3}, True),
        (RequirementType.STAT, {"stat": "strength", "value": 3, "count": 4}, True),
        (RequirementType.ATTACK, {"attack": 5, "count": 6}, False),
    ]
    async_session.add_all(
        QuestRequirement(quest_id=quest.id, requirement_type=kind, requirement_data=data, is_mandatory=mandatory)
        for kind, data, mandatory in gates
    )
    await crud.quest_crud.assign_to_vault(async_session, quest.id, vault.id, is_visible=True)
    await async_session.commit()

    read = await crud.quest_crud.get_read_for_vault(async_session, quest_id=quest.id, vault_id=vault.id)

    strongest = quest_profile(4, 2)
    assert read.encounter.model_dump() == {
        "min_party": 4,
        "required_power": strongest.required_power,
        "complete_power": strongest.complete_power,
    }


async def test_catalog_danger_bands_a_quest_its_level_gate_would_wave_through(
    async_session: AsyncSession, vault
) -> None:
    # A level-1 gate alone would band this strong dweller clean; danger 5 asks for a full veteran squad.
    _quest, link, _dweller = await _started_combat_quest(async_session, vault, special=10, level=5, danger=5)

    assert link.encounter_snapshot["band"] == "repelled"
    assert link.encounter_snapshot["min_party"] == game_config.exploration.dispatch.quest_danger_profiles[5].min_party


@pytest.mark.parametrize(
    ("flag_on", "special", "level", "expected"), [(False, 10, 5, 480), (True, 10, 5, 240), (True, 1, 1, 720)]
)
async def test_party_strength_picks_a_point_in_a_weekly_duration_range(
    async_session: AsyncSession,
    vault,
    monkeypatch: pytest.MonkeyPatch,
    flag_on: bool,
    special: int,
    level: int,
    expected: int,
) -> None:
    monkeypatch.setattr("app.utils.quest_duration.catalog_duration_ranges", lambda: {"Range Weekly": (240, 720)})
    monkeypatch.setattr(game_config.features, "quest_duration_by_party", flag_on)
    state = await game_state_crud.get_or_create(async_session, vault.id)
    state.weekly_quests_period = objective_periods(utcnow())[1]
    await async_session.commit()

    _quest, link, _dweller = await _started_combat_quest(
        async_session,
        vault,
        special=special,
        level=level,
        title="Range Weekly",
        quest_type="repeatable",
        duration_minutes=480,
    )

    assert link.duration_minutes == expected


@pytest.mark.parametrize(("flag_on", "expected"), [(False, 480), (True, 240)])
async def test_vault_quest_read_estimates_duration_for_the_selected_team(
    async_session: AsyncSession, vault, monkeypatch: pytest.MonkeyPatch, flag_on: bool, expected: int
) -> None:
    monkeypatch.setattr("app.utils.quest_duration.catalog_duration_ranges", lambda: {"Range Weekly": (240, 720)})
    monkeypatch.setattr(game_config.features, "quest_duration_by_party", flag_on)
    quest = await crud.quest_crud.create(
        async_session,
        obj_in=_quest_in(title="Range Weekly", quest_type="repeatable", duration_minutes=480, quest_category="combat"),
    )
    async_session.add(
        QuestRequirement(
            quest_id=quest.id,
            requirement_type=RequirementType.LEVEL,
            requirement_data={"level": 1, "count": 1},
            is_mandatory=True,
        )
    )
    await crud.quest_crud.assign_to_vault(async_session, quest.id, vault.id, is_visible=True)
    dweller = Dweller(
        **(create_fake_adult_dweller() | dict.fromkeys(SPECIAL, 10) | {"level": 5, "health": 100, "max_health": 100}),
        vault_id=vault.id,
    )
    async_session.add_all([Room(**create_overseers_office(), vault_id=vault.id), dweller])
    await async_session.commit()
    await team_service.assign_quest_team(async_session, quest.id, vault.id, [dweller.id])

    read = await crud.quest_crud.get_read_for_vault(async_session, quest_id=quest.id, vault_id=vault.id)

    assert read is not None
    assert read.duration_minutes == 480
    assert read.estimated_duration_minutes == expected


async def test_vault_quest_detail_uses_the_vault_estimate(
    async_session: AsyncSession, vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("app.utils.quest_duration.catalog_duration_ranges", lambda: {"Range Weekly": (240, 720)})
    monkeypatch.setattr(game_config.features, "quest_duration_by_party", False)
    quest = await crud.quest_crud.create(
        async_session, obj_in=_quest_in(title="Range Weekly", quest_type="repeatable", duration_minutes=480)
    )
    await crud.quest_crud.assign_to_vault(async_session, quest.id, vault.id, is_visible=True)
    async_session.add(Room(**create_overseers_office(tier=3), vault_id=vault.id))
    await async_session.commit()

    read = await quest_service.get_vault_quest(async_session, vault.id, quest.id)

    # Tier-3 office: 480 x 0.8, the same figure the vault list and Start resolve.
    assert read.estimated_duration_minutes == 384
