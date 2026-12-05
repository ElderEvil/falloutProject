"""Work XP accrues per tick of game time, so an offline window pays what live play would."""

from unittest.mock import AsyncMock, patch

import pytest
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import RoomTypeEnum, SPECIALEnum
from app.core.game_config import game_config
from app.crud.room import room as room_crud
from app.models.dweller import Dweller
from app.models.room import Room
from app.models.vault import Vault
from app.schemas.room import RoomCreate
from app.services.dweller_service import dweller_service
from app.services.game_tick.dwellers_tick import process_dwellers


async def _production_room(async_session: AsyncSession, vault: Vault) -> Room:
    return await room_crud.create(
        db_session=async_session,
        obj_in=RoomCreate(
            name="Power Plant",
            category=RoomTypeEnum.PRODUCTION,
            tier=1,
            size=3,
            capacity=2,
            ability=SPECIALEnum.STRENGTH,
            base_cost=1000,
            t2_upgrade_cost=2500,
            t3_upgrade_cost=5000,
            size_min=1,
            size_max=3,
            vault_id=vault.id,
        ),
    )


async def _working_dweller(async_session: AsyncSession, vault: Vault, dweller: Dweller) -> Dweller:
    # SPECIAL 5 stays under the efficiency threshold, so the award is exactly the configured rate.
    dweller.strength = 5
    dweller.experience = 0
    async_session.add(dweller)
    await async_session.commit()
    room = await _production_room(async_session, vault)
    await dweller_service.move_to_room(async_session, dweller.id, room.id)
    await async_session.refresh(dweller)
    return dweller


async def _tick_window(async_session: AsyncSession, vault_id, seconds: int, *, boundary_advanced: bool = True) -> int:
    with patch(
        "app.services.leveling_service.leveling_service.check_level_up",
        new=AsyncMock(return_value=(False, 0)),
    ):
        stats = await process_dwellers(
            async_session, vault_id, seconds_passed=seconds, boundary_advanced=boundary_advanced
        )
    return stats["xp_awarded"]


async def test_catchup_pays_the_same_xp_as_the_live_ticks_it_replaces(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    dweller = await _working_dweller(async_session, vault, dweller)
    interval = game_config.game_loop.tick_interval
    window = 3600 // interval * interval
    per_tick = game_config.leveling.work_xp_per_tick

    live_xp = sum([await _tick_window(async_session, vault.id, interval) for _ in range(window // interval)])

    dweller.experience = 0
    async_session.add(dweller)
    await async_session.commit()
    catchup_xp = await _tick_window(async_session, vault.id, window)

    await async_session.refresh(dweller)
    expected = window // interval * per_tick
    assert (live_xp, catchup_xp, dweller.experience) == (expected, expected, expected)


@pytest.mark.parametrize("window", [60, 90], ids=["one_tick", "partial_tick"])
async def test_window_scales_the_per_tick_rate(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, window: int
) -> None:
    dweller = await _working_dweller(async_session, vault, dweller)
    per_tick = game_config.leveling.work_xp_per_tick
    expected = per_tick * window // game_config.game_loop.tick_interval

    assert await _tick_window(async_session, vault.id, window) == expected


@pytest.mark.parametrize("window", [0, -60], ids=["zero", "negative"])
async def test_empty_window_pays_nothing(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, window: int
) -> None:
    dweller = await _working_dweller(async_session, vault, dweller)

    assert await _tick_window(async_session, vault.id, window) == 0
    await async_session.refresh(dweller)
    assert dweller.experience == 0


async def test_rolled_back_window_pays_nothing_until_it_replays(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    # The resource phase rolled back, so the next tick replays this interval in full.
    dweller = await _working_dweller(async_session, vault, dweller)

    assert await _tick_window(async_session, vault.id, 3600, boundary_advanced=False) == 0
    await async_session.refresh(dweller)
    assert dweller.experience == 0
