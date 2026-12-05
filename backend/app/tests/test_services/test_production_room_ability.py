"""Regression tests for issue #1700: ENDURANCE production rooms and build atomicity."""

from __future__ import annotations

from uuid import UUID

import pytest
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import RoomTypeEnum, SPECIALEnum
from app.models.room import Room
from app.models.vault import Vault
from app.schemas.dweller import DwellerCreate
from app.schemas.room import RoomBuild, RoomCreate
from app.services.room_service import room_service
from app.tests.factory.dwellers import create_rush_dweller_payload
from app.utils.room_rules import room_refund


async def _staffed_vault(session: AsyncSession, vault: Vault, caps: int = 100_000) -> Vault:
    """A vault that affords the bottler and meets its 100-dweller requirement."""
    vault.bottle_caps = caps
    session.add(vault)
    await session.commit()
    for _ in range(100):
        await crud.dweller.create(
            session, obj_in=DwellerCreate(vault_id=vault.id, **create_rush_dweller_payload()), commit=False
        )
    await session.commit()
    await session.refresh(vault)
    return vault


async def _elevator(session: AsyncSession, vault: Vault) -> Room:
    """Ground-floor elevator the bottler can be built next to."""
    return await crud.room.create(
        session,
        obj_in=RoomCreate(
            vault_id=vault.id,
            name="Elevator",
            category=RoomTypeEnum.MISC,
            ability=None,
            base_cost=100,
            t2_upgrade_cost=None,
            t3_upgrade_cost=None,
            size_min=1,
            size_max=1,
            size=1,
            tier=1,
            coordinate_x=0,
            coordinate_y=0,
        ),
    )


async def _build_bottler(session: AsyncSession, vault: Vault) -> Room:
    await _elevator(session, vault)
    return await room_service.build_room(
        session, RoomBuild(vault_id=vault.id, room_name="Nuka-Cola bottler", coordinate_x=1, coordinate_y=0)
    )


async def _caps(session: AsyncSession, vault: Vault) -> int:
    await session.refresh(vault)
    return vault.bottle_caps


async def _maxes(session: AsyncSession, vault: Vault) -> tuple[int, int, int]:
    await session.refresh(vault)
    return (vault.power_max, vault.food_max, vault.water_max)


def _power_generator(vault_id: UUID, *, ability: SPECIALEnum) -> RoomCreate:
    return RoomCreate(
        vault_id=vault_id,
        name="Power Generator",
        category=RoomTypeEnum.PRODUCTION,
        ability=ability,
        base_cost=100,
        incremental_cost=25,
        t2_upgrade_cost=500,
        t3_upgrade_cost=1500,
        size_min=3,
        size_max=9,
        size=3,
        coordinate_x=0,
        coordinate_y=0,
        capacity_formula="25*S*(L+1)",
        output_formula="(2*S*(L+4))-2",
    )


async def test_endurance_production_room_builds_and_shares_its_capacity(async_session, vault):
    await _staffed_vault(async_session, vault)

    room = await _build_bottler(async_session, vault)

    assert (room.ability, room.category, room.tier, room.capacity) == (
        SPECIALEnum.ENDURANCE,
        RoomTypeEnum.PRODUCTION,
        1,
        300,
    )
    assert await _caps(async_session, vault) == 97_000
    assert await _maxes(async_session, vault) == (100, 100, 100)


async def test_endurance_production_room_upgrade_reshapes_capacity(async_session, vault):
    await _staffed_vault(async_session, vault)
    room = await _build_bottler(async_session, vault)

    upgraded = await room_service.upgrade_room(async_session, room.id)

    assert (upgraded.tier, upgraded.capacity) == (2, 450)
    assert await _caps(async_session, vault) == 82_000
    assert await _maxes(async_session, vault) == (150, 150, 150)


async def test_endurance_production_room_destroy_reverses_capacity(async_session, vault):
    await _staffed_vault(async_session, vault)
    room = await _build_bottler(async_session, vault)
    refund = room_refund(room)

    await room_service.destroy_room(async_session, room.id)

    assert await _caps(async_session, vault) == 97_000 + refund
    assert await _maxes(async_session, vault) == (0, 0, 0)


async def test_build_with_unplaceable_ability_leaves_caps_and_rows_untouched(async_session, vault):
    vault = await _staffed_vault(async_session, vault)
    rooms_before = len(await crud.room.get_all_by_vault(async_session, vault.id))

    with pytest.raises(ValueError, match="Invalid room ability: luck"):
        await room_service._build(db_session=async_session, obj_in=_power_generator(vault.id, ability=SPECIALEnum.LUCK))

    # A caller that catches the rejection and commits must still see the pre-build vault.
    await async_session.commit()
    assert await _caps(async_session, vault) == 100_000
    assert len(await crud.room.get_all_by_vault(async_session, vault.id)) == rooms_before
