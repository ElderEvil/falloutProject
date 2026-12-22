from datetime import timedelta
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import event
from sqlmodel import col, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import (
    DwellerStatusEnum,
    NotificationType,
    RaidStatus,
    RoomTypeEnum,
    SPECIALEnum,
    VaultModeEnum,
    VaultRelationStatus,
)
from app.core.event_bus import GameEvent, event_bus
from app.core.game_config import game_config
from app.core.stream_manager import sse_manager
from app.crud import raid as raid_crud
from app.crud import vault_relation as relation_crud
from app.models.dweller import Dweller
from app.models.junk import Junk
from app.models.notification import Notification
from app.models.raid import Raid
from app.models.room import Room
from app.models.storage import Storage
from app.models.vault import Vault
from app.services.medical_service import use_stimpack
from app.services.notification_service import NotificationService
from app.services.raid_service import raid_service
from app.services.vault_service import vault_service
from app.tests.factory.dwellers import create_fake_adult_dweller
from app.utils.exceptions import ResourceConflictException
from app.utils.leveling import calculate_xp_required
from app.utils.time import utcnow


@pytest.fixture(autouse=True)
def _raid_rails_off(monkeypatch: pytest.MonkeyPatch) -> None:
    """Fixture vaults are minutes old and lopsided; the rails are tested on their own below."""
    monkeypatch.setattr(game_config.diplomacy, "raid_new_vault_hours", 0)
    monkeypatch.setattr(game_config.diplomacy, "raid_min_dwellers", 0)
    monkeypatch.setattr(game_config.diplomacy, "raid_power_gap_pct", 0)


async def _at_war(db_session: AsyncSession, first: Vault, second: Vault) -> None:
    await relation_crud.get_or_create(
        db_session,
        vault_id=first.id,
        other_vault_id=second.id,
        status=VaultRelationStatus.WAR,
    )
    await db_session.commit()


async def _door(db_session: AsyncSession, vault: Vault) -> Room:
    room = Room(
        name="Vault Door",
        category=RoomTypeEnum.MISC,
        ability=None,
        base_cost=100,
        size_min=6,
        size_max=6,
        size=6,
        coordinate_x=0,
        coordinate_y=0,
        vault_id=vault.id,
    )
    db_session.add(room)
    await db_session.commit()
    await db_session.refresh(room)
    return room


async def _resolve_now(db_session: AsyncSession, raid_id) -> None:
    raid = await raid_crud.get(db_session, raid_id)
    assert raid is not None
    raid.resolves_at = utcnow() - timedelta(minutes=1)
    db_session.add(raid)
    await db_session.commit()


def _set_up_winning_attack(dweller: Dweller, dweller_in_vault: Dweller, door: Room) -> None:
    dweller.level = 50
    dweller.experience = 0
    dweller.strength = dweller.perception = dweller.endurance = 10
    dweller.charisma = dweller.intelligence = dweller.agility = dweller.luck = 10
    dweller.health = 1_000
    dweller.max_health = 1_000
    dweller_in_vault.room_id = door.id
    dweller_in_vault.status = DwellerStatusEnum.WORKING
    dweller_in_vault.health = 1
    dweller_in_vault.max_health = 100


async def test_door_guards_defend_and_the_win_pays_caps(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
    dweller_in_vault: Dweller,
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    door = await _door(async_session, defender)
    vault.bottle_caps = 5_000
    defender.bottle_caps = 5_000
    _set_up_winning_attack(dweller, dweller_in_vault, door)
    # A peer-strength guard keeps the loot ratio at 1: this test is about the caps payout, not the cut.
    dweller_in_vault.level = dweller.level
    dweller_in_vault.strength = dweller_in_vault.perception = dweller_in_vault.endurance = 10
    dweller_in_vault.charisma = dweller_in_vault.intelligence = dweller_in_vault.agility = dweller_in_vault.luck = 10
    async_session.add(dweller)
    async_session.add(dweller_in_vault)
    await async_session.commit()

    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    assert launched.status == RaidStatus.TRAVELLING
    assert launched.injured == []
    raid = await raid_crud.get(async_session, launched.raid_id)
    assert raid is not None
    assert len(raid.defender_snapshot["members"]) == 1
    assert raid.defender_snapshot["members"][0]["dweller_id"] == str(dweller_in_vault.id)

    await _resolve_now(async_session, launched.raid_id)
    resolved = (await raid_service.list_raids(async_session, vault.id))[0]
    assert resolved.status == RaidStatus.RESOLVED
    assert resolved.outcome == "attacker"
    assert resolved.loot_caps == 500
    # The list is the replay door: a fought raid carries its journal entries.
    assert resolved.journal, "a settled fight exposes its journal"
    assert all(entry.message for entry in resolved.journal)
    assert resolved.xp_per_survivor == 60
    guard = (await raid_service.list_raids(async_session, defender.id))[0]
    assert guard.xp_per_survivor == 30
    assert guard.journal == resolved.journal
    await async_session.refresh(dweller)
    assert dweller.experience == 60

    await async_session.refresh(vault)
    await async_session.refresh(defender)
    await async_session.refresh(dweller_in_vault)
    assert vault.bottle_caps == 5_500
    assert defender.bottle_caps == 4_500
    # Standard mode: the beaten guard is wounded to the floor, never killed.
    assert not dweller_in_vault.is_dead
    assert dweller_in_vault.experience == 30
    assert dweller_in_vault.health == 25

    result = await async_session.exec(
        select(Notification).where(
            col(Notification.user_id) == vault.user_id,
            col(Notification.notification_type).in_([NotificationType.COMBAT_VICTORY, NotificationType.COMBAT_DEFEAT]),
        )
    )
    notice = result.one()
    assert "+60 XP per survivor" in notice.message
    assert notice.meta_data
    assert notice.meta_data["xp_per_survivor"] == 60


async def test_raid_injuries_follow_live_health_and_vault_membership(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
    dweller_in_vault: Dweller,
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    _set_up_winning_attack(dweller, dweller_in_vault, await _door(async_session, defender))
    dweller.radiation = 0
    dweller.first_name = dweller_in_vault.first_name
    dweller.last_name = dweller_in_vault.last_name
    await async_session.commit()
    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    await _resolve_now(async_session, launched.raid_id)
    resolved = (await raid_service.list_raids(async_session, vault.id))[0]

    # Both participants took hits. Each log only links its own living injured dwellers.
    assert [entry.id for entry in resolved.injured] == [dweller.id]
    guard_log = (await raid_service.list_raids(async_session, defender.id))[0]
    assert [entry.model_dump() for entry in guard_log.injured] == [
        {
            "id": dweller_in_vault.id,
            "display_name": dweller_in_vault.display_name,
            "health": 25,
            "effective_max_health": 100,
        }
    ]
    # Radiation caps recovery. Reaching that ceiling removes the shortcut, preserving the report.
    dweller_in_vault.radiation = 10
    dweller_in_vault.health = 90
    await async_session.commit()
    recovered = (await raid_service.list_raids(async_session, defender.id))[0]
    assert recovered.injured == []
    assert recovered.casualties == guard_log.casualties == [dweller_in_vault.display_name]


async def test_a_survival_raid_kills_the_beaten_defender(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
    dweller_in_vault: Dweller,
) -> None:
    """Survival is the only lethal mode, and the owner is told the dweller was lost."""
    _, defender = user_with_vault
    for settlement in (vault, defender):
        settlement.vault_mode = VaultModeEnum.SURVIVAL.value
        settlement.bottle_caps = 5_000
        async_session.add(settlement)
    await _at_war(async_session, vault, defender)
    door = await _door(async_session, defender)
    _set_up_winning_attack(dweller, dweller_in_vault, door)
    async_session.add(dweller)
    async_session.add(dweller_in_vault)
    await async_session.commit()

    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    await _resolve_now(async_session, launched.raid_id)
    resolved = (await raid_service.list_raids(async_session, vault.id))[0]

    assert resolved.outcome == "attacker"
    await async_session.refresh(dweller_in_vault)
    assert dweller_in_vault.experience == 0
    assert dweller_in_vault.is_dead, "survival marks a beaten defender as lost, not wounded"
    report = (await raid_service.list_raids(async_session, defender.id))[0]
    assert report.injured == []
    assert report.xp_per_survivor == 0

    delivered = await async_session.exec(
        select(Notification).where(
            col(Notification.user_id) == defender.user_id,
            col(Notification.notification_type) == NotificationType.DWELLER_DIED,
        )
    )
    assert delivered.all(), "the defender's owner gets the death notice"


async def test_an_abandoned_vault_loses_the_fight_but_not_its_guards(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
    dweller_in_vault: Dweller,
) -> None:
    """An owner gone past the freeze cannot defend: the raid pays out, the guards are spared (issue 1904)."""
    from app.crud.game_state import game_state_crud

    _, defender = user_with_vault
    for settlement in (vault, defender):
        settlement.vault_mode = VaultModeEnum.SURVIVAL.value
        settlement.bottle_caps = 5_000
        async_session.add(settlement)
    state = await game_state_crud.get_or_create(async_session, defender.id)
    state.last_activity_time = utcnow() - timedelta(days=game_config.game_loop.frozen_after_days + 1)
    state.last_presence_at = None
    async_session.add(state)
    await _at_war(async_session, vault, defender)
    door = await _door(async_session, defender)
    _set_up_winning_attack(dweller, dweller_in_vault, door)
    async_session.add(dweller)
    async_session.add(dweller_in_vault)
    await async_session.commit()

    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    raid = await raid_crud.get(async_session, launched.raid_id)
    assert raid is not None
    assert raid.defender_snapshot["abandoned"] is True
    await _resolve_now(async_session, launched.raid_id)
    resolved = (await raid_service.list_raids(async_session, vault.id))[0]

    assert resolved.outcome == "attacker"
    await async_session.refresh(dweller_in_vault)
    assert not dweller_in_vault.is_dead
    assert dweller_in_vault.health == 1, "the guard keeps the health it had"


async def test_healing_a_guard_in_transit_can_prevent_a_survival_death(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple, dweller_in_vault: Dweller
) -> None:
    _, defender = user_with_vault
    vault.vault_mode = defender.vault_mode = VaultModeEnum.SURVIVAL.value
    await _at_war(async_session, vault, defender)
    guard = dweller_in_vault
    guard.room_id = (await _door(async_session, defender)).id
    guard.status = DwellerStatusEnum.WORKING
    guard.max_health = 1_000
    guard.health = guard.stimpack = 1
    dweller.level = 5
    dweller.max_health = dweller.health = 1_000
    await async_session.commit()

    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    healed_hp = (await use_stimpack(async_session, guard.id)).health
    await _resolve_now(async_session, launched.raid_id)
    report = (await raid_service.list_raids(async_session, defender.id))[0]
    damage = sum(hit.damage for hit in report.journal or [] if hit.kind == "hit" and hit.target_id == str(guard.id))
    assert 1 <= damage < healed_hp
    await async_session.refresh(guard)
    assert not guard.is_dead
    assert guard.health == healed_hp - damage
    assert report.casualties == []


async def test_a_second_raid_is_refused_while_one_is_in_the_field(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    await raid_service.create_raid(async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id])
    with pytest.raises(ResourceConflictException):
        await raid_service.create_raid(async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id])


async def test_raids_require_war(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple
) -> None:
    _, defender = user_with_vault
    before = dweller.status, dweller.experience
    with pytest.raises(ResourceConflictException):
        await raid_service.create_raid(async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id])
    await async_session.refresh(dweller)
    assert (dweller.status, dweller.experience) == before
    assert (await async_session.exec(select(Raid))).all() == []


async def test_the_first_occupied_room_defends_when_the_door_is_empty(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
    dweller_in_vault: Dweller,
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    await _door(async_session, defender)
    room = Room(
        name="Power Generator",
        category=RoomTypeEnum.PRODUCTION,
        ability=SPECIALEnum.STRENGTH,
        base_cost=100,
        size_min=3,
        size_max=6,
        size=3,
        coordinate_x=3,
        coordinate_y=1,
        vault_id=defender.id,
    )
    async_session.add(room)
    await async_session.commit()
    await async_session.refresh(room)
    dweller_in_vault.room_id = room.id
    dweller_in_vault.status = DwellerStatusEnum.WORKING
    async_session.add(dweller_in_vault)
    await async_session.commit()

    preview = await raid_service.preview_defence(async_session, defender)
    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    raid = await raid_crud.get(async_session, launched.raid_id)
    assert raid is not None
    assert raid.defender_room_id == room.id
    assert [member["dweller_id"] for member in raid.defender_snapshot["members"]] == [str(dweller_in_vault.id)]
    assert preview.room_name == room.name
    assert [guard.dweller_id for guard in preview.guards] == [dweller_in_vault.id]
    assert preview.total_power == raid.defender_snapshot["members"][0]["power"]


async def test_unopposed_raid_wins_and_takes_caps(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    vault.bottle_caps = 5_000
    defender.bottle_caps = 5_000
    async_session.add(vault)
    async_session.add(defender)
    await async_session.commit()

    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    raid = await raid_crud.get(async_session, launched.raid_id)
    assert raid is not None
    assert raid.defender_snapshot["members"] == []
    before = dweller.experience

    await _resolve_now(async_session, launched.raid_id)
    resolved = (await raid_service.list_raids(async_session, vault.id))[0]
    assert resolved.outcome == "attacker"
    assert resolved.loot_caps == 500
    assert resolved.casualties == []
    await async_session.refresh(dweller)
    assert dweller.experience == before

    await async_session.refresh(vault)
    await async_session.refresh(defender)
    assert vault.bottle_caps == 5_500
    assert defender.bottle_caps == 4_500


async def test_settlement_is_idempotent(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
    dweller_in_vault: Dweller,
) -> None:
    _, defender = user_with_vault
    _set_up_winning_attack(dweller, dweller_in_vault, await _door(async_session, defender))
    second = Dweller(**create_fake_adult_dweller(), vault_id=vault.id)
    second.experience = 0
    async_session.add(second)
    await _at_war(async_session, vault, defender)
    vault.bottle_caps = 5_000
    defender.bottle_caps = 5_000
    async_session.add(vault)
    async_session.add(defender)
    await async_session.commit()

    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id, second.id]
    )
    await _resolve_now(async_session, launched.raid_id)
    report = (await raid_service.list_raids(async_session, vault.id))[0]
    assert report.xp_per_survivor == 60
    await async_session.refresh(vault)
    await async_session.refresh(defender)
    caps_after_first = (vault.bottle_caps, defender.bottle_caps)

    await raid_service.list_raids(async_session, vault.id)
    await async_session.refresh(vault)
    await async_session.refresh(defender)
    assert (vault.bottle_caps, defender.bottle_caps) == caps_after_first
    for member in (dweller, second):
        await async_session.refresh(member)
        assert member.experience == 60
    await async_session.refresh(dweller_in_vault)
    assert dweller_in_vault.experience == 30


async def test_a_wiped_raiding_party_loses_and_takes_no_loot(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
    dweller_in_vault: Dweller,
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    door = await _door(async_session, defender)
    vault.bottle_caps = 5_000
    defender.bottle_caps = 5_000
    dweller.experience = 0
    dweller.level = 1
    dweller.health = 1
    dweller.max_health = 100
    dweller_in_vault.room_id = door.id
    dweller_in_vault.status = DwellerStatusEnum.WORKING
    dweller_in_vault.level = 50
    dweller_in_vault.strength = dweller_in_vault.perception = dweller_in_vault.endurance = 10
    dweller_in_vault.health = 1_000
    dweller_in_vault.max_health = 1_000
    async_session.add(dweller)
    async_session.add(dweller_in_vault)
    await async_session.commit()

    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    await _resolve_now(async_session, launched.raid_id)
    resolved = (await raid_service.list_raids(async_session, vault.id))[0]

    assert resolved.outcome == "defender"
    assert resolved.loot_caps == 0
    assert len(resolved.casualties) == 1
    await async_session.refresh(dweller)
    await async_session.refresh(vault)
    await async_session.refresh(defender)
    # Standard mode: the raider is wounded to the floor, not killed.
    assert not dweller.is_dead
    assert dweller.health == 25
    assert dweller.experience == 30
    await async_session.refresh(dweller_in_vault)
    assert dweller_in_vault.experience == 60
    assert vault.bottle_caps == 5_000
    assert defender.bottle_caps == 5_000


async def test_the_loot_quote_floors_at_a_hundred_caps(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
) -> None:
    """Ten percent of a small vault would be a sad handful; the floor is the point of a raid."""
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    vault.bottle_caps = 5_000
    defender.bottle_caps = 300
    async_session.add(vault)
    async_session.add(defender)
    await async_session.commit()

    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    raid = await raid_crud.get(async_session, launched.raid_id)
    assert raid is not None
    assert raid.loot_quoted == 100

    await _resolve_now(async_session, launched.raid_id)
    resolved = (await raid_service.list_raids(async_session, vault.id))[0]
    assert resolved.loot_caps == 100


async def test_a_standard_win_pays_caps_and_no_junk(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
) -> None:
    """Caps are a transfer, the junk is created value: standard pays only the transfer."""
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    vault.bottle_caps = 5_000
    defender.bottle_caps = 5_000
    async_session.add(vault)
    async_session.add(defender)
    await async_session.commit()
    storage = Storage(vault_id=vault.id, max_space=50)
    async_session.add(storage)
    await async_session.commit()
    await async_session.refresh(storage)

    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    await _resolve_now(async_session, launched.raid_id)
    resolved = (await raid_service.list_raids(async_session, vault.id))[0]

    assert resolved.outcome == "attacker"
    assert resolved.loot_caps == 500
    assert resolved.loot_item is None
    result = await async_session.exec(select(Junk).where(col(Junk.storage_id) == storage.id))
    assert result.all() == []


async def test_a_survival_win_pays_one_junk_with_the_caps(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
) -> None:
    """Survival is the mode that can cost a dweller, so it is the mode that pays the item."""
    _, defender = user_with_vault
    for settlement in (vault, defender):
        settlement.vault_mode = VaultModeEnum.SURVIVAL.value
        settlement.bottle_caps = 5_000
        async_session.add(settlement)
    await _at_war(async_session, vault, defender)
    await async_session.commit()
    storage = Storage(vault_id=vault.id, max_space=50)
    async_session.add(storage)
    await async_session.commit()
    await async_session.refresh(storage)

    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    await _resolve_now(async_session, launched.raid_id)
    resolved = (await raid_service.list_raids(async_session, vault.id))[0]

    assert resolved.outcome == "attacker"
    assert resolved.loot_caps == 500
    assert resolved.loot_item == "Scrap Metal"
    result = await async_session.exec(select(Junk).where(col(Junk.storage_id) == storage.id))
    assert len(result.all()) == 1

    # The party hauls the salvage home: a surviving raider carries it, and the replay says so.
    assert resolved.loot_carrier == f"{dweller.first_name} {dweller.last_name or ''}".strip()
    loot_line = [entry for entry in resolved.journal or [] if entry.kind == "loot"]
    assert len(loot_line) == 1
    assert loot_line[0].carrier == resolved.loot_carrier
    assert "carries Scrap Metal home" in loot_line[0].message

    told = await async_session.exec(
        select(Notification).where(
            col(Notification.user_id) == vault.user_id,
            col(Notification.notification_type) == NotificationType.COMBAT_VICTORY,
        )
    )
    assert any("carried home by" in notice.message for notice in told.all())


async def test_the_defender_read_keeps_the_attacker_loot_private(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
    dweller_in_vault: Dweller,
) -> None:
    """Both sides watch one fight; only the attacker's copy says what the salvage was."""
    _, defender = user_with_vault
    for settlement in (vault, defender):
        settlement.vault_mode = VaultModeEnum.SURVIVAL.value
        settlement.bottle_caps = 5_000
        async_session.add(settlement)
    await _at_war(async_session, vault, defender)
    door = await _door(async_session, defender)
    _set_up_winning_attack(dweller, dweller_in_vault, door)
    async_session.add(dweller_in_vault)
    await async_session.commit()
    storage = Storage(vault_id=vault.id, max_space=50)
    async_session.add(storage)
    await async_session.commit()

    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    await _resolve_now(async_session, launched.raid_id)

    attacker_read = (await raid_service.list_raids(async_session, vault.id))[0]
    defender_read = (await raid_service.list_raids(async_session, defender.id))[0]

    assert attacker_read.outcome == "attacker"
    assert attacker_read.loot_item == "Scrap Metal"
    assert attacker_read.loot_carrier
    assert any(entry.kind == "loot" for entry in attacker_read.journal or [])

    assert defender_read.loot_item is None
    assert defender_read.loot_carrier is None
    assert all(entry.kind != "loot" for entry in defender_read.journal or [])
    # The fight itself is still shared: the defender sees every hit.
    assert any(entry.kind == "hit" for entry in defender_read.journal or [])


async def test_a_survival_settlement_rolls_back_the_scrap_and_its_carrier(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The junk and the journal line land with the caps: one failure must undo the lot."""
    _, defender = user_with_vault
    for settlement in (vault, defender):
        settlement.vault_mode = VaultModeEnum.SURVIVAL.value
        settlement.bottle_caps = 5_000
        async_session.add(settlement)
    await _at_war(async_session, vault, defender)
    await async_session.commit()
    storage = Storage(vault_id=vault.id, max_space=50)
    async_session.add(storage)
    await async_session.commit()
    await async_session.refresh(storage)
    storage_id = storage.id

    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    await _resolve_now(async_session, launched.raid_id)

    async def boom(*args, **kwargs):
        raise RuntimeError("late result notification failed")

    monkeypatch.setattr(NotificationService, "create_and_send", boom)
    await raid_service.list_raids(async_session, vault.id)

    junk = await async_session.exec(select(Junk).where(col(Junk.storage_id) == storage_id))
    assert junk.all() == [], "the salvage must not survive a rolled-back settlement"
    raid = await raid_crud.get(async_session, launched.raid_id)
    assert raid is not None
    assert RaidStatus(raid.status) == RaidStatus.TRAVELLING
    assert raid.journal is None
    assert raid.item_granted is False
    await async_session.refresh(vault)
    await async_session.refresh(defender)
    assert vault.bottle_caps == 5_000
    assert defender.bottle_caps == 5_000


async def test_hard_delete_is_refused_while_a_raid_is_in_the_field(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    await raid_service.create_raid(async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id])

    with pytest.raises(ResourceConflictException):
        await vault_service.delete_vault(async_session, defender.id, soft=False)


async def test_soft_deleted_target_releases_raiders_without_loot(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    vault.bottle_caps = 5_000
    defender.bottle_caps = 5_000
    async_session.add(vault)
    async_session.add(defender)
    await async_session.commit()

    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    await vault_service.delete_vault(async_session, defender.id, soft=True)
    await _resolve_now(async_session, launched.raid_id)

    resolved = (await raid_service.list_raids(async_session, vault.id))[0]
    assert resolved.status == RaidStatus.RESOLVED
    assert resolved.outcome == "defender"
    assert resolved.loot_caps == 0
    await async_session.refresh(vault)
    await async_session.refresh(dweller)
    assert vault.bottle_caps == 5_000
    assert dweller.status == DwellerStatusEnum.IDLE


async def test_a_transferred_raider_is_not_restored_into_the_attacker(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)

    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    room = await _door(async_session, defender)
    dweller.vault_id = defender.id
    dweller.status = DwellerStatusEnum.WORKING
    dweller.room_id = room.id
    async_session.add(dweller)
    await async_session.commit()

    await _resolve_now(async_session, launched.raid_id)
    resolved = (await raid_service.list_raids(async_session, vault.id))[0]

    assert resolved.outcome == "defender"
    await async_session.refresh(dweller)
    assert dweller.vault_id == defender.id
    assert dweller.status == DwellerStatusEnum.WORKING
    assert dweller.room_id == room.id


async def test_unpositioned_room_does_not_outrank_a_positioned_room(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
    dweller_in_vault: Dweller,
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    await _door(async_session, defender)
    unpositioned = Room(
        name="Power Generator",
        category=RoomTypeEnum.PRODUCTION,
        ability=SPECIALEnum.STRENGTH,
        base_cost=100,
        size_min=3,
        size_max=6,
        size=3,
        vault_id=defender.id,
    )
    positioned = Room(
        name="Diner",
        category=RoomTypeEnum.PRODUCTION,
        ability=SPECIALEnum.AGILITY,
        base_cost=100,
        size_min=3,
        size_max=6,
        size=3,
        coordinate_x=3,
        coordinate_y=1,
        vault_id=defender.id,
    )
    second = Dweller(**create_fake_adult_dweller(), vault_id=defender.id)
    async_session.add(unpositioned)
    async_session.add(positioned)
    async_session.add(second)
    await async_session.commit()
    await async_session.refresh(unpositioned)
    await async_session.refresh(positioned)

    dweller_in_vault.room_id = unpositioned.id
    dweller_in_vault.status = DwellerStatusEnum.WORKING
    second.room_id = positioned.id
    second.status = DwellerStatusEnum.WORKING
    async_session.add(dweller_in_vault)
    async_session.add(second)
    await async_session.commit()

    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    raid = await raid_crud.get(async_session, launched.raid_id)
    assert raid is not None
    assert raid.defender_room_id == positioned.id


async def test_soft_deleted_target_does_not_restore_a_transferred_raider(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)

    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    room = await _door(async_session, defender)
    dweller.vault_id = defender.id
    dweller.status = DwellerStatusEnum.WORKING
    dweller.room_id = room.id
    async_session.add(dweller)
    await async_session.commit()
    await vault_service.delete_vault(async_session, defender.id, soft=True)

    await _resolve_now(async_session, launched.raid_id)
    resolved = (await raid_service.list_raids(async_session, vault.id))[0]

    assert resolved.outcome == "defender"
    await async_session.refresh(dweller)
    assert dweller.vault_id == defender.id
    assert dweller.status == DwellerStatusEnum.WORKING
    assert dweller.room_id == room.id


@pytest.mark.parametrize("failure", [NotificationType.COMBAT_DEFEAT, NotificationType.LEVEL_UP])
async def test_late_notification_failure_rolls_back_loot_and_raider_status(
    failure: NotificationType,
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
    dweller_in_vault: Dweller,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    _set_up_winning_attack(dweller, dweller_in_vault, await _door(async_session, defender))
    threshold = calculate_xp_required(dweller_in_vault.level + 1)
    dweller_in_vault.experience = threshold - 15
    monkeypatch.setattr(game_config.combat, "xp_per_difficulty", 15)
    vault.bottle_caps = 5_000
    defender.bottle_caps = 5_000
    async_session.add(vault)
    async_session.add(defender)
    await async_session.commit()

    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    await _resolve_now(async_session, launched.raid_id)

    monkeypatch.setattr(game_config.combat, "xp_per_difficulty", 0)
    publish = AsyncMock()
    monkeypatch.setattr(sse_manager, "publish", publish)
    deliveries = []

    async def on_level_up(_event, vault_id, payload):
        deliveries.append((vault_id, payload["level"]))

    def fail_result_notice(_mapper, _connection, row):
        if row.notification_type == failure:
            raise RuntimeError("late result notification failed")

    event_bus.subscribe(GameEvent.DWELLER_LEVEL_UP, on_level_up)
    event.listen(Notification, "before_insert", fail_result_notice)
    try:
        assert await raid_service.resolve_due(async_session) == 0
    finally:
        event.remove(Notification, "before_insert", fail_result_notice)
        event_bus.unsubscribe(GameEvent.DWELLER_LEVEL_UP, on_level_up)
    publish.assert_not_awaited()
    assert deliveries == []
    await async_session.refresh(dweller_in_vault)
    assert (dweller_in_vault.experience, dweller_in_vault.level, dweller_in_vault.health) == (threshold - 15, 5, 1)
    await async_session.refresh(vault)
    await async_session.refresh(defender)
    await async_session.refresh(dweller)
    raid = await raid_crud.get(async_session, launched.raid_id)
    assert raid is not None
    assert vault.bottle_caps == 5_000
    assert defender.bottle_caps == 5_000
    assert dweller.experience == 0
    assert dweller.status == DwellerStatusEnum.RAIDING
    assert RaidStatus(raid.status) == RaidStatus.TRAVELLING
    assert raid.resolved_at is None
    notifications = await async_session.exec(
        select(Notification).where(
            col(Notification.notification_type).in_(
                [NotificationType.COMBAT_VICTORY, NotificationType.COMBAT_DEFEAT, NotificationType.LEVEL_UP]
            )
        )
    )
    assert notifications.all() == []

    # A retry uses the launch rate and delivers the level-up once, even after another sweep.
    event_bus.subscribe(GameEvent.DWELLER_LEVEL_UP, on_level_up)
    try:
        assert await raid_service.resolve_due(async_session) == 1
        assert await raid_service.resolve_due(async_session) == 0
    finally:
        event_bus.unsubscribe(GameEvent.DWELLER_LEVEL_UP, on_level_up)
    await async_session.refresh(dweller)
    await async_session.refresh(dweller_in_vault)
    assert dweller.experience == 30
    assert (dweller_in_vault.experience, dweller_in_vault.level) == (threshold, 6)
    assert dweller_in_vault.health == dweller_in_vault.max_health
    assert deliveries == [(defender.id, 6)]
    notices = await async_session.exec(
        select(Notification).where(Notification.notification_type == NotificationType.LEVEL_UP)
    )
    assert notices.one().from_dweller_id == dweller_in_vault.id
