"""The raid rails: age, population, shield, cooldown, power gap, war-by-raid and the launch warning."""

from collections.abc import AsyncGenerator
from datetime import timedelta
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
from sqlalchemy import event
from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.api.deps import get_current_active_user
from app.core.enums import DwellerStatusEnum, NotificationType, RaidStatus, RoomTypeEnum, VaultRelationStatus
from app.core.game_config import game_config
from app.core.stream_manager import sse_manager
from app.crud import raid as raid_crud
from app.crud import vault_relation as relation_crud
from app.models.dweller import Dweller
from app.models.notification import Notification
from app.models.raid import Raid
from app.models.room import Room
from app.models.user import User
from app.models.vault import Vault
from app.services.map import reads
from app.services.raid_service import raid_service
from app.tests.factory.dwellers import create_fake_adult_dweller
from app.tests.factory.rooms import create_rush_room_payload
from app.tests.factory.vaults import create_fake_vault
from app.utils.exceptions import ResourceConflictException, ValidationException
from app.utils.time import utcnow
from main import app


@pytest.fixture(autouse=True)
def _rails(monkeypatch: pytest.MonkeyPatch) -> None:
    """Diplomacy on, every rail off: each test switches on exactly the rail it is about."""
    monkeypatch.setattr(game_config.features, "vault_diplomacy", True)
    monkeypatch.setattr(game_config.diplomacy, "raid_new_vault_hours", 0)
    monkeypatch.setattr(game_config.diplomacy, "raid_min_dwellers", 0)
    monkeypatch.setattr(game_config.diplomacy, "raid_power_gap_pct", 0)


@pytest_asyncio.fixture(name="owner")
async def owner_fixture(user: User) -> AsyncGenerator[User]:
    app.dependency_overrides[get_current_active_user] = lambda: user
    try:
        yield user
    finally:
        app.dependency_overrides.pop(get_current_active_user, None)


async def _at_war(db_session: AsyncSession, first: Vault, second: Vault) -> None:
    await relation_crud.get_or_create(
        db_session, vault_id=first.id, other_vault_id=second.id, status=VaultRelationStatus.WAR
    )
    await db_session.commit()


async def test_new_vault_is_safe_for_its_first_day(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
    dweller_in_vault: Dweller,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    monkeypatch.setattr(game_config.diplomacy, "raid_new_vault_hours", 24)
    defender.created_at = utcnow()
    async_session.add(defender)
    await async_session.commit()

    with pytest.raises(ResourceConflictException, match="Too new"):
        await raid_service.create_raid(async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id])


async def test_a_small_vault_is_not_a_target(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
    dweller_in_vault: Dweller,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    monkeypatch.setattr(game_config.diplomacy, "raid_min_dwellers", 10)

    with pytest.raises(ResourceConflictException, match="Too small"):
        await raid_service.create_raid(async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id])


async def test_a_shielded_vault_is_refused(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple, dweller_in_vault: Dweller
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    defender.shielded_until = utcnow() + timedelta(hours=3)
    async_session.add(defender)
    await async_session.commit()

    with pytest.raises(ResourceConflictException, match="Shielded"):
        await raid_service.create_raid(async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id])


async def test_an_active_raid_is_refused_before_the_cooldown(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple, dweller_in_vault: Dweller
) -> None:
    """The field raid is the fact the player must act on; the cooldown must not mask it."""
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    await raid_service.create_raid(async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id])

    with pytest.raises(ResourceConflictException, match="already has a raid in the field"):
        await raid_service.create_raid(async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id])


async def test_one_raid_per_cooldown(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple, dweller_in_vault: Dweller
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id]
    )
    # Close the raid so "already in the field" cannot be what refuses the second launch.
    raid = await raid_crud.get_for_update(async_session, launched.raid_id)
    assert raid is not None
    raid.status = RaidStatus.RESOLVED
    raid.resolved_at = utcnow()
    async_session.add(raid)
    await async_session.commit()

    with pytest.raises(ResourceConflictException, match="raid again in"):
        await raid_service.create_raid(async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id])


async def test_the_power_gap_refuses_a_weak_guard(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
    dweller_in_vault: Dweller,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    monkeypatch.setattr(game_config.diplomacy, "raid_power_gap_pct", 25)
    door = await _door(async_session, defender)
    dweller.level = 50
    dweller.strength = dweller.perception = dweller.endurance = 10
    dweller.charisma = dweller.intelligence = dweller.agility = dweller.luck = 10
    dweller_in_vault.level = 1
    dweller_in_vault.room_id = door.id
    dweller_in_vault.status = DwellerStatusEnum.WORKING
    async_session.add(dweller)
    async_session.add(dweller_in_vault)
    await async_session.commit()

    with pytest.raises(ValidationException, match="too weak"):
        await raid_service.create_raid(async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id])


async def _door(async_session: AsyncSession, defender: Vault) -> Room:
    door = Room(
        name="Vault Door",
        category=RoomTypeEnum.MISC,
        base_cost=100,
        size_min=6,
        size_max=6,
        size=6,
        coordinate_x=0,
        coordinate_y=0,
        vault_id=defender.id,
    )
    async_session.add(door)
    await async_session.commit()
    await async_session.refresh(door)
    return door


async def test_a_weaker_guard_is_raided_for_a_smaller_cut(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
    dweller_in_vault: Dweller,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, defender = user_with_vault
    await _at_war(async_session, vault, defender)
    monkeypatch.setattr(game_config.diplomacy, "raid_power_gap_pct", 99)
    full = raid_service._quote_loot(defender)
    assert full > 0
    dweller.level = 50
    dweller.strength = dweller.perception = dweller.endurance = 10
    dweller_in_vault.level = 1
    dweller_in_vault.room_id = (await _door(async_session, defender)).id
    dweller_in_vault.status = DwellerStatusEnum.WORKING
    async_session.add(dweller)
    async_session.add(dweller_in_vault)
    await async_session.commit()

    await raid_service.create_raid(async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id])

    raid = (await async_session.exec(select(Raid).where(Raid.attacker_vault_id == vault.id))).one()
    ratio = raid_service._guard_ratio(raid.attacker_snapshot, raid.defender_snapshot)
    assert 0 < ratio < 1
    assert raid.loot_quoted == int(full * ratio) < full


async def test_a_raid_declares_war_on_a_pair_that_never_met(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple, dweller_in_vault: Dweller
) -> None:
    _, defender = user_with_vault
    launched = await raid_service.create_raid(
        async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id], declare_war=True
    )
    assert launched.status == RaidStatus.TRAVELLING

    relation = await relation_crud.get_pair(async_session, vault_id=vault.id, other_vault_id=defender.id)
    assert relation is not None
    assert VaultRelationStatus(relation.status) == VaultRelationStatus.WAR


async def test_the_defender_is_warned_at_launch(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple, dweller_in_vault: Dweller
) -> None:
    defender_user, defender = user_with_vault
    await _at_war(async_session, vault, defender)

    await raid_service.create_raid(async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id])

    result = await async_session.exec(
        select(Notification).where(
            Notification.user_id == defender_user.id,
            Notification.notification_type == NotificationType.COMBAT_STARTED,
        )
    )
    notice = result.first()
    assert notice is not None
    assert "arrives in 30 minutes" in notice.message


async def test_second_attacker_sees_busy_target_and_cannot_start_war(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple, superuser: User
) -> None:
    _, defender = user_with_vault
    rival = Vault(**create_fake_vault(), user_id=superuser.id)
    raider = Dweller(**create_fake_adult_dweller(), vault_id=rival.id)
    async_session.add_all([rival, raider])
    await _at_war(async_session, vault, defender)
    await raid_service.create_raid(async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id])
    rival_id, target_id = rival.id, defender.id
    atlas = await reads.get_vault_map(async_session, rival)
    marker = next(m for m in atlas.player_vaults if m.vault_id == target_id)
    assert not marker.raidable
    assert marker.raid_blocked_reason == "Another raid is already heading here."

    with pytest.raises(ResourceConflictException, match="Another raid"):
        await raid_service.create_raid(
            async_session, rival_id, target_vault_id=target_id, dweller_ids=[raider.id], declare_war=True
        )
    await async_session.rollback()
    assert await relation_crud.get_pair(async_session, vault_id=rival_id, other_vault_id=target_id) is None
    assert not await raid_crud.list_for_vault(async_session, rival_id)
    await async_session.refresh(raider)
    assert raider.status != DwellerStatusEnum.RAIDING
    warnings = await async_session.exec(
        select(Notification).where(Notification.notification_type == NotificationType.COMBAT_STARTED)
    )
    assert len(warnings.all()) == 1


async def test_standard_nonfatal_hit_also_respects_wound_floor(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple
) -> None:
    _, defender = user_with_vault
    dweller.health = dweller.max_health = 101
    key = str(dweller.id)
    await raid_service._apply_casualties(
        async_session,
        {"attacker": [{"dweller_id": key, "name": "Ada"}], "defender": []},
        {key: dweller},
        {key: 100},
        vault,
        defender,
        lethal=False,
    )
    assert dweller.health == 26


@pytest.mark.parametrize("failure", ["warning_insert", "commit"])
async def test_failed_launch_leaves_no_war_raid_or_warning(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
    monkeypatch: pytest.MonkeyPatch,
    failure: str,
) -> None:
    _, defender = user_with_vault
    room = Room(**create_rush_room_payload(), vault_id=vault.id)
    async_session.add(room)
    dweller.room_id = room.id
    dweller.status = DwellerStatusEnum.WORKING
    await async_session.commit()
    publish = AsyncMock()
    monkeypatch.setattr(sse_manager, "publish", publish)
    source, target, room_id = vault.id, defender.id, room.id

    def fail_launch(*_args) -> None:
        raise RuntimeError(f"launch failed at {failure}")

    # A premature commit of the declaration would survive the later warning insert failure.
    hook = (
        (Notification, "after_insert") if failure == "warning_insert" else (async_session.sync_session, "before_commit")
    )
    event.listen(*hook, fail_launch)
    try:
        with pytest.raises(RuntimeError, match=f"launch failed at {failure}"):
            await raid_service.create_raid(
                async_session, source, target_vault_id=target, dweller_ids=[dweller.id], declare_war=True
            )
    finally:
        event.remove(*hook, fail_launch)
    await async_session.rollback()
    await async_session.refresh(dweller)
    assert dweller.status == DwellerStatusEnum.WORKING
    assert dweller.room_id == room_id
    assert not await raid_crud.list_for_vault(async_session, source)
    assert await relation_crud.get_pair(async_session, vault_id=source, other_vault_id=target) is None
    assert not (await async_session.exec(select(Notification))).all()
    assert not async_session.info.get("deferred_notification_deliveries")
    publish.assert_not_awaited()


async def test_a_same_owner_target_is_refused_by_atlas_launch_and_recon(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple
) -> None:
    _, defender = user_with_vault
    defender.user_id = vault.user_id
    async_session.add(defender)
    await async_session.commit()
    await _at_war(async_session, vault, defender)

    atlas = await reads.get_vault_map(async_session, vault)
    marker = next(m for m in atlas.player_vaults if m.vault_id == defender.id)
    assert not marker.raidable
    assert marker.raid_blocked_reason == "That vault belongs to your own account."

    with pytest.raises(ResourceConflictException, match="belongs to your own account"):
        await raid_service.create_raid(async_session, vault.id, target_vault_id=defender.id, dweller_ids=[dweller.id])
    with pytest.raises(ResourceConflictException, match="belongs to your own account"):
        await raid_service.scout_defence(async_session, vault, defender.id, superuser=False)


async def test_the_atlas_marks_a_vault_whose_owner_is_gone_past_the_freeze(
    async_session: AsyncSession, vault: Vault, user_with_vault: tuple
) -> None:
    from app.crud.game_state import game_state_crud

    _, defender = user_with_vault
    defender_id = defender.id
    state = await game_state_crud.get_or_create(async_session, defender_id)

    async def marked() -> bool:
        atlas = await reads.get_vault_map(async_session, vault)
        return next(m for m in atlas.player_vaults if m.vault_id == defender_id).abandoned

    assert not await marked()
    state.last_activity_time = utcnow() - timedelta(days=game_config.game_loop.frozen_after_days + 1)
    await async_session.commit()
    assert await marked()
    # A vault-view heartbeat counts as presence, like the tick freeze.
    state.last_presence_at = utcnow()
    await async_session.commit()
    assert not await marked()
