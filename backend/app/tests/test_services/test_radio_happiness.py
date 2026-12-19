"""Integration: the radio broadcast is a per-dweller saturating top-up toward the floor."""

from __future__ import annotations

import pytest
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.game_config import game_config
from app.models.dweller import Dweller
from app.models.room import Room
from app.models.vault import Vault
from app.schemas.dweller import DwellerCreate
from app.schemas.room import RoomCreate
from app.services.happiness_service import happiness_service
from app.tests.factory.dwellers import create_fake_dweller
from app.tests.factory.rooms import create_fake_room


async def _room(session: AsyncSession, vault: Vault, name: str) -> Room:
    data = create_fake_room() | {"name": name, "size": 3, "size_min": 3, "size_max": 3}
    return await crud.room.create(db_session=session, obj_in=RoomCreate(**data, vault_id=vault.id))


async def _dweller(
    session: AsyncSession,
    vault: Vault,
    room: Room,
    *,
    first_name: str,
    status: str = "working",
    happiness: int = 50,
    charisma: int = 5,
) -> Dweller:
    data = create_fake_dweller() | {
        "first_name": first_name,
        "status": status,
        "happiness": happiness,
        "charisma": charisma,
        "health": 100,
        "max_health": 100,
        "radiation": 0,
        "age_group": "adult",
    }
    dweller = await crud.dweller.create(db_session=session, obj_in=DwellerCreate(**data, vault_id=vault.id))
    # DwellerCreate does not carry a room, so post the dweller explicitly or the studio is never staffed.
    dweller.room_id = room.id
    session.add(dweller)
    await session.commit()
    await session.refresh(dweller)
    return dweller


async def _radio_vault(session: AsyncSession, vault: Vault) -> tuple[Room, Room]:
    """A staffed studio and a power room, with full resources and happiness mode on."""
    studio = await _room(session, vault, "Radio studio")
    power = await _room(session, vault, "Power Generator")
    await _dweller(session, vault, studio, first_name="DJ")
    vault.power = vault.food = vault.water = 90
    vault.power_max = vault.food_max = vault.water_max = 100
    vault.radio_mode = "happiness"
    session.add(vault)
    await session.commit()
    return studio, power


def _effective(dweller: Dweller) -> float:
    return dweller.happiness + dweller.happiness_remainder


@pytest.mark.asyncio
async def test_unhappy_dweller_recovers_faster_on_air(async_session: AsyncSession, vault: Vault) -> None:
    _studio, power = await _radio_vault(async_session, vault)
    dweller = await _dweller(async_session, vault, power, first_name="Low", happiness=30)

    async def recover(mode: str) -> float:
        dweller.happiness = 30
        dweller.happiness_remainder = 0.0
        vault.radio_mode = mode
        async_session.add_all([dweller, vault])
        await async_session.commit()
        for _ in range(10):
            await happiness_service.update_vault_happiness(async_session, vault.id, seconds_passed=60)
        await async_session.refresh(dweller)
        return _effective(dweller)

    quiet = await recover("recruitment")
    on_air = await recover("happiness")

    assert 30 < quiet < on_air < game_config.radio.happiness_floor


@pytest.mark.asyncio
async def test_above_floor_dweller_still_gains_from_the_broadcast(async_session: AsyncSession, vault: Vault) -> None:
    _studio, power = await _radio_vault(async_session, vault)
    dweller = await _dweller(async_session, vault, power, first_name="High", happiness=85)

    async def settle(mode: str) -> float:
        dweller.happiness = 85
        dweller.happiness_remainder = 0.0
        vault.radio_mode = mode
        async_session.add_all([dweller, vault])
        await async_session.commit()
        for _ in range(30):
            await happiness_service.update_vault_happiness(async_session, vault.id, seconds_passed=60)
        await async_session.refresh(dweller)
        return _effective(dweller)

    quiet = await settle("recruitment")
    on_air = await settle("happiness")

    # Happy dwellers keep the broadcast's contentment lift; only the extra top-up stops at the floor.
    assert on_air > quiet


@pytest.mark.asyncio
async def test_higher_happiness_gains_less_from_the_broadcast(async_session: AsyncSession, vault: Vault) -> None:
    _studio, power = await _radio_vault(async_session, vault)
    low = await _dweller(async_session, vault, power, first_name="Low", happiness=20)
    high = await _dweller(async_session, vault, power, first_name="High", happiness=50)

    await happiness_service.update_vault_happiness(async_session, vault.id, seconds_passed=60)
    await async_session.refresh(low)
    await async_session.refresh(high)

    assert _effective(low) - 20 > _effective(high) - 50 > 0
