"""Database-backed coverage for the utility tiers of ``auto_assign_all_rooms``.

These assert the persisted posting (room and status), which mocked CRUD cannot show.
"""

from __future__ import annotations

from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import AgeGroupEnum, DwellerStatusEnum, GenderEnum, RarityEnum, RoomTypeEnum, SPECIALEnum
from app.schemas.dweller import DwellerCreate
from app.schemas.room import RoomCreate
from app.services.dweller_assignment_service import dweller_assignment_service
from app.utils.time import utcnow


async def _create_adult(async_session: AsyncSession, vault, first_name: str = "Ada"):
    return await crud.dweller.create(
        async_session,
        DwellerCreate(
            first_name=first_name,
            last_name="Assignable",
            gender=GenderEnum.FEMALE,
            rarity=RarityEnum.COMMON,
            age_group=AgeGroupEnum.ADULT,
            birth_date=utcnow(),
            vault_id=vault.id,
        ),
    )


async def _create_room(
    async_session: AsyncSession,
    vault,
    name: str,
    category: RoomTypeEnum,
    ability: SPECIALEnum | None,
):
    return await crud.room.create(
        async_session,
        RoomCreate(
            name=name,
            category=category,
            ability=ability,
            base_cost=100,
            incremental_cost=50,
            t2_upgrade_cost=500,
            t3_upgrade_cost=1500,
            capacity=4,
            output=1,
            size_min=1,
            size_max=3,
            size=3,
            vault_id=vault.id,
        ),
    )


async def _add_office(async_session: AsyncSession, vault) -> None:
    """Every vault-wide pass is gated behind the Overseer's Office."""
    await _create_room(async_session, vault, "Overseer's Office", RoomTypeEnum.MISC, None)


async def test_radio_studio_is_staffed(async_session: AsyncSession, vault) -> None:
    """Radio studios ship as PRODUCTION + CHARISMA, which the production tier's abilities never match."""
    await _add_office(async_session, vault)
    dweller = await _create_adult(async_session, vault)
    studio = await _create_room(async_session, vault, "Radio studio", RoomTypeEnum.PRODUCTION, SPECIALEnum.CHARISMA)

    result = await dweller_assignment_service.auto_assign_all_rooms(async_session, vault.id)

    await async_session.refresh(dweller)
    assert result["assigned_count"] == 1
    assert result["assignments"][0]["room_id"] == str(studio.id)
    assert dweller.room_id == studio.id
    assert dweller.status == DwellerStatusEnum.WORKING


async def test_response_station_is_staffed(async_session: AsyncSession, vault) -> None:
    await _add_office(async_session, vault)
    dweller = await _create_adult(async_session, vault)
    station = await _create_room(async_session, vault, "Response Station", RoomTypeEnum.RESPONSE, SPECIALEnum.ENDURANCE)

    result = await dweller_assignment_service.auto_assign_all_rooms(async_session, vault.id)

    await async_session.refresh(dweller)
    assert result["assigned_count"] == 1
    assert dweller.room_id == station.id
    assert dweller.status == DwellerStatusEnum.WORKING


async def test_storage_room_is_staffed(async_session: AsyncSession, vault) -> None:
    """Storage workers feed the vault-wide weapon-maintenance pool, so the room must accept postings."""
    await _add_office(async_session, vault)
    dweller = await _create_adult(async_session, vault)
    storage = await _create_room(async_session, vault, "Storage room", RoomTypeEnum.CAPACITY, SPECIALEnum.ENDURANCE)

    result = await dweller_assignment_service.auto_assign_all_rooms(async_session, vault.id)

    await async_session.refresh(dweller)
    assert result["assigned_count"] == 1
    assert dweller.room_id == storage.id
    assert dweller.status == DwellerStatusEnum.WORKING


async def test_living_quarters_are_never_staffed(async_session: AsyncSession, vault) -> None:
    """CAPACITY + CHARISMA is Living Quarters: a posting there means RESTING, and family scenarios own them."""
    await _add_office(async_session, vault)
    dweller = await _create_adult(async_session, vault)
    living = await _create_room(async_session, vault, "Living room", RoomTypeEnum.CAPACITY, SPECIALEnum.CHARISMA)

    result = await dweller_assignment_service.auto_assign_all_rooms(async_session, vault.id)

    await async_session.refresh(dweller)
    assert result["assigned_count"] == 0
    assert result["assignments"] == []
    assert dweller.room_id is None
    assert dweller.status != DwellerStatusEnum.RESTING
    assert living.id is not None
