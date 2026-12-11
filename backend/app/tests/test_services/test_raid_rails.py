"""The raid rails: age, population, shield, cooldown, power gap, war-by-raid and the launch warning."""

from collections.abc import AsyncGenerator
from datetime import timedelta

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.api.deps import get_current_active_user
from app.core.enums import DwellerStatusEnum, NotificationType, RaidStatus, RoomTypeEnum, VaultRelationStatus
from app.core.game_config import game_config
from app.crud import raid as raid_crud
from app.crud import vault_relation as relation_crud
from app.models.dweller import Dweller
from app.models.notification import Notification
from app.models.room import Room
from app.models.user import User
from app.models.vault import Vault
from app.services.raid_service import raid_service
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

    result = await async_session.execute(
        select(Notification).where(
            Notification.user_id == defender_user.id,
            Notification.notification_type == NotificationType.COMBAT_STARTED,
        )
    )
    notice = result.scalars().first()
    assert notice is not None
    assert "arrives in 30 minutes" in notice.message
