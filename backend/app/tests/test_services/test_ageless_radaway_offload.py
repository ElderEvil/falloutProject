"""Ageless appearance edits offload carried RadAway into storage, clamped to medical capacity.

The offload used to write the whole carried amount regardless of free capacity; the next
resource tick clamped storage back to the Science Lab cap and reported the cut as negative
radaway production, so the difference silently vanished.
"""

import pytest
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import AgeGroupEnum, RoomTypeEnum, SPECIALEnum
from app.crud.storage import storage as storage_crud
from app.models.storage import Storage
from app.schemas.room import RoomCreate
from app.services.dweller_service import dweller_service
from app.services.resource_manager_service import ResourceManager

LAB_CAPACITY = 30


async def _science_lab(async_session: AsyncSession, vault) -> None:
    await crud.room.create(
        db_session=async_session,
        obj_in=RoomCreate(
            vault_id=vault.id,
            name="Science Lab",
            category=RoomTypeEnum.PRODUCTION,
            ability=SPECIALEnum.INTELLIGENCE,
            base_cost=100,
            incremental_cost=50,
            t2_upgrade_cost=500,
            t3_upgrade_cost=1500,
            capacity=LAB_CAPACITY,
            output=10,
            size_min=1,
            size_max=3,
            size=1,
            tier=1,
            coordinate_x=1,
            coordinate_y=1,
        ),
    )


async def _storage(async_session: AsyncSession, vault, radaway: int) -> Storage:
    storage = await storage_crud.get_by_vault(async_session, vault.id)
    if storage is None:
        storage = Storage(vault_id=vault.id)
    storage.radaway = radaway
    async_session.add(storage)
    await async_session.commit()
    return storage


async def _offload_onto_ageless(async_session: AsyncSession, dweller, radaway: int) -> None:
    dweller.age_group = AgeGroupEnum.ELDER
    async_session.add(dweller)
    await async_session.commit()
    await dweller_service.update_dweller(
        async_session,
        dweller.id,
        {"radaway": radaway, "visual_attributes": {"race": "ghoul", "state_of_being": "sane"}},
    )


@pytest.mark.asyncio
async def test_offload_fills_storage_to_capacity_and_keeps_the_remainder_carried(
    async_session: AsyncSession, vault, dweller
) -> None:
    await _science_lab(async_session, vault)
    storage = await _storage(async_session, vault, radaway=25)

    await _offload_onto_ageless(async_session, dweller, radaway=15)

    await async_session.refresh(storage)
    await async_session.refresh(dweller)
    assert storage.radaway == LAB_CAPACITY, "the offload must stop at the Medical capacity"
    assert dweller.radaway == 10, "the RadAway that did not fit must stay on the dweller"


@pytest.mark.asyncio
async def test_tick_after_a_capped_offload_reports_no_negative_radaway_delta(
    async_session: AsyncSession, vault, dweller
) -> None:
    await _science_lab(async_session, vault)
    storage = await _storage(async_session, vault, radaway=25)
    await _offload_onto_ageless(async_session, dweller, radaway=15)

    _, events = await ResourceManager().process_vault_resources(async_session, vault.id, 60)

    await async_session.refresh(storage)
    assert events.production.radaway == 0, "the clamp must not surface as negative production"
    assert storage.radaway == LAB_CAPACITY
