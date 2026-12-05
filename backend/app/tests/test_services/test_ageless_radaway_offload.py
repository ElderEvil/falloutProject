"""Ageless appearance edits offload carried RadAway into storage, clamped to medical capacity.

The offload used to write the whole carried amount regardless of free capacity; the next
resource tick clamped storage back to the Science Lab cap and reported the cut as negative
radaway production, so the difference silently vanished.
"""

from contextlib import asynccontextmanager
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import event
from sqlalchemy.exc import SQLAlchemyError
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import AgeGroupEnum, DwellerStatusEnum, RoomTypeEnum, SPECIALEnum
from app.crud.storage import storage as storage_crud
from app.models.dweller import Dweller
from app.models.room import Room
from app.models.storage import Storage
from app.schemas.room import RoomCreate
from app.services.dweller_service import dweller_service
from app.services.resource_manager_service import ResourceManager

LAB_CAPACITY = 30


async def _science_lab(async_session: AsyncSession, vault) -> Room:
    return await crud.room.create(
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
    return room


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


@asynccontextmanager
async def _fail_first_storage_write(async_session: AsyncSession):
    """Break the first ``UPDATE storage`` so the offload fails at its own row write."""
    connection = await async_session.connection()
    state = {"failed": False}

    def hook(_conn, _cursor, statement, parameters, _context, _many):
        normalized = statement.lstrip().upper()
        if normalized.startswith("UPDATE STORAGE") and not state["failed"]:
            state["failed"] = True
            return "UPDATE missing_storage_table SET radaway = 0", ()
        return statement, parameters

    event.listen(connection.sync_connection, "before_cursor_execute", hook, retval=True)
    try:
        yield state
    finally:
        event.remove(connection.sync_connection, "before_cursor_execute", hook)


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
    lab = await _science_lab(async_session, vault)
    storage = await _storage(async_session, vault, radaway=25)
    await _offload_onto_ageless(async_session, dweller, radaway=15)
    # Staff the lab: with zero production the tick short-circuits before the capacity clamp,
    # so the negative-delta branch this test names would never execute.
    dweller.room_id = lab.id
    dweller.status = DwellerStatusEnum.WORKING
    async_session.add(dweller)
    await async_session.commit()

    _, events = await ResourceManager().process_vault_resources(async_session, vault.id, 60)

    await async_session.refresh(storage)
    assert events.production.radaway == 0, "the clamp must not surface as negative production"
    assert storage.radaway == LAB_CAPACITY


@pytest.mark.asyncio
async def test_offload_without_medical_capacity_keeps_every_dose_carried(
    async_session: AsyncSession, vault, dweller
) -> None:
    storage = await _storage(async_session, vault, radaway=5)

    await _offload_onto_ageless(async_session, dweller, radaway=15)

    await async_session.refresh(storage)
    await async_session.refresh(dweller)
    assert storage.radaway == 5, "no Science Lab means no capacity, so storage must not move"
    assert dweller.radaway == 15, "carried RadAway must survive when nothing fits"


@pytest.mark.parametrize("stored", [LAB_CAPACITY, LAB_CAPACITY + 10])
@pytest.mark.asyncio
async def test_offload_moves_nothing_when_storage_is_at_or_over_capacity(
    async_session: AsyncSession, vault, dweller, stored: int
) -> None:
    await _science_lab(async_session, vault)
    storage = await _storage(async_session, vault, radaway=stored)

    await _offload_onto_ageless(async_session, dweller, radaway=15)

    await async_session.refresh(storage)
    await async_session.refresh(dweller)
    assert storage.radaway == stored, "a full storage must not be topped up past its own level"
    assert dweller.radaway == 15, "carried RadAway must survive when nothing fits"


@pytest.mark.asyncio
async def test_offload_rolls_back_storage_and_dweller_when_the_storage_write_fails(
    async_session: AsyncSession, vault, dweller
) -> None:
    vault_id, dweller_id = vault.id, dweller.id
    await _science_lab(async_session, vault)
    storage = await _storage(async_session, vault, radaway=25)
    dweller.age_group = AgeGroupEnum.ELDER
    dweller.radiation = 30
    dweller.radaway = 12
    async_session.add(dweller)
    await async_session.commit()

    with patch("app.services.dweller_service.event_bus.emit", new_callable=AsyncMock) as emit:
        async with _fail_first_storage_write(async_session) as failure:
            with pytest.raises(SQLAlchemyError):
                await dweller_service.update_dweller(
                    async_session,
                    dweller_id,
                    {"radaway": 15, "visual_attributes": {"race": "ghoul", "state_of_being": "sane"}},
                )
    assert failure["failed"], "the fault hook never reached the storage write"
    emit.assert_not_awaited()

    # Rollback expires every instance, so reload by ids captured before the write: touching a
    # lazy attribute here would fire IO outside the greenlet.
    await async_session.rollback()
    reloaded_storage = await storage_crud.get_by_vault(async_session, vault_id)
    reloaded_dweller = await async_session.get(Dweller, dweller_id)
    assert reloaded_storage is not None
    assert reloaded_dweller is not None
    assert reloaded_storage.radaway == 25, "the staged offload must not reach storage"
    assert reloaded_dweller.radaway == 12, "the dweller's prior dose count must survive"
    assert reloaded_dweller.radiation == 30, "the whole dweller write must roll back, not just radaway"
    assert reloaded_dweller.age_group == AgeGroupEnum.ELDER, "the age normalization must roll back too"
