"""A revivable dweller keeps their bed, so reviving one can never overfill the vault (109/108)."""

import pytest
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import DeathCauseEnum, RoomTypeEnum, SPECIALEnum
from app.models.dweller import Dweller
from app.models.vault import Vault
from app.schemas.dweller import DwellerCreate
from app.schemas.room import RoomCreate
from app.services.dweller_service import dweller_service
from app.services.family.death_service import death_service
from app.services.room_service import room_service
from app.services.vault import population, reads
from app.tests.factory.dwellers import create_fake_adult_dweller
from app.tests.factory.rooms import create_fake_room
from app.utils.exceptions import NoLivingSpaceError


async def _resident(async_session: AsyncSession, vault: Vault) -> Dweller:
    data = create_fake_adult_dweller() | {"health": 100, "max_health": 100}
    return await crud.dweller.create(async_session, obj_in=DwellerCreate(**data, vault_id=vault.id))


async def _full_vault(async_session: AsyncSession, vault: Vault) -> list[Dweller]:
    residents = [await _resident(async_session, vault) for _ in range(2)]
    vault.population_max = await crud.vault.get_population(db_session=async_session, vault_id=vault.id)
    vault.bottle_caps = 100_000
    async_session.add(vault)
    await async_session.commit()
    return residents


async def test_nobody_takes_the_bed_of_a_dweller_who_can_be_revived(async_session: AsyncSession, vault: Vault) -> None:
    fallen, _ = await _full_vault(async_session, vault)
    limit, vault_id, fallen_id = vault.population_max, vault.id, fallen.id
    user = await crud.user.get(async_session, vault.user_id)
    await death_service.mark_as_dead(async_session, fallen, DeathCauseEnum.INCIDENT)

    with pytest.raises(NoLivingSpaceError):
        await dweller_service.create_random_dweller(async_session, vault_id)
    await async_session.rollback()

    await async_session.refresh(user)
    await death_service.revive_dweller(async_session, fallen_id, user)
    assert await crud.vault.get_population(db_session=async_session, vault_id=vault_id) == limit


async def test_a_permanent_death_frees_the_bed(async_session: AsyncSession, vault: Vault) -> None:
    fallen, _ = await _full_vault(async_session, vault)
    limit = vault.population_max
    await death_service.mark_as_dead(async_session, fallen, DeathCauseEnum.INCIDENT)
    fallen.is_permanently_dead = True
    async_session.add(fallen)
    await async_session.commit()

    await dweller_service.create_random_dweller(async_session, vault.id)

    assert await crud.vault.get_population(db_session=async_session, vault_id=vault.id) == limit


async def test_restoring_a_removed_dweller_needs_a_free_bed(async_session: AsyncSession, vault: Vault) -> None:
    removed, _ = await _full_vault(async_session, vault)
    await dweller_service.soft_delete_dweller(async_session, removed.id)
    await dweller_service.create_random_dweller(async_session, vault.id)

    with pytest.raises(NoLivingSpaceError):
        await dweller_service.restore_dweller(async_session, removed.id)
    await async_session.rollback()

    await async_session.refresh(removed)
    assert removed.is_deleted is True


async def test_vault_reads_report_beds_held_for_revival(async_session: AsyncSession, vault: Vault) -> None:
    fallen, _ = await _full_vault(async_session, vault)
    limit = vault.population_max
    await death_service.mark_as_dead(async_session, fallen, DeathCauseEnum.INCIDENT)

    read = await reads.get_vault_with_room_and_dweller_count(db_session=async_session, vault_id=vault.id)
    summary = await population.summarize(async_session, vault)

    assert (read.dweller_count, read.awaiting_revival_count) == (limit - 1, 1)
    assert (summary.total, summary.awaiting_revival) == (limit - 1, 1)


async def test_reviving_into_an_already_overfull_vault_is_refused_for_free(
    async_session: AsyncSession, vault: Vault
) -> None:
    fallen, _ = await _full_vault(async_session, vault)
    vault_id, fallen_id = vault.id, fallen.id
    user = await crud.user.get(async_session, vault.user_id)
    await death_service.mark_as_dead(async_session, fallen, DeathCauseEnum.INCIDENT)
    vault.population_max -= 1
    async_session.add(vault)
    await async_session.commit()

    with pytest.raises(NoLivingSpaceError):
        await death_service.revive_dweller(async_session, fallen_id, user)
    await async_session.rollback()

    assert (await crud.dweller.get(async_session, fallen_id)).is_dead is True
    assert (await crud.vault.get(async_session, vault_id)).bottle_caps == 100_000


@pytest.mark.parametrize(("spare", "allowed"), [(0, False), (8, True)])
async def test_living_quarters_in_use_cannot_be_demolished(
    async_session: AsyncSession, vault: Vault, spare: int, allowed: bool
) -> None:
    await _full_vault(async_session, vault)
    data = create_fake_room() | {
        "name": "Living room",
        "category": RoomTypeEnum.CAPACITY,
        "ability": SPECIALEnum.CHARISMA,
        "capacity": 8,
        "coordinate_x": 5,
        "coordinate_y": 5,
    }
    room = await crud.room.create(async_session, RoomCreate(**data, vault_id=vault.id))
    vault.population_max += spare
    async_session.add(vault)
    await async_session.commit()
    vault_id, room_id, limit = vault.id, room.id, vault.population_max

    if allowed:
        await room_service.destroy_room(async_session, room_id)
    else:
        with pytest.raises(NoLivingSpaceError):
            await room_service.destroy_room(async_session, room_id)
        await async_session.rollback()

    rooms = {r.id for r in await crud.room.get_all_by_vault(async_session, vault_id)}
    assert (room_id in rooms) is not allowed
    assert (await crud.vault.get(async_session, vault_id)).population_max == limit - (8 if allowed else 0)
