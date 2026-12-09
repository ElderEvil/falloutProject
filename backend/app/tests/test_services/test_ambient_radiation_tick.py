"""Ambient radiation: minute windows, the per-tick cap, one dose per dweller and flag parity."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from app import crud
from app.core.enums import RoomTypeEnum, SPECIALEnum
from app.core.game_config import game_config
from app.options.races import progression_of
from app.options.state_progression import STATE_PROGRESSION
from app.schemas.dweller import DwellerCreate
from app.schemas.room import RoomCreate
from app.services.game_tick import ambient_radiation_tick
from app.services.game_tick.ambient_radiation_tick import process_ambient_radiation
from app.tests.factory.dwellers import create_rush_dweller_payload
from app.utils import state_exposure

START = datetime(2026, 12, 9, 12, 0, tzinfo=UTC)


@pytest.fixture(name="progression_on")
def progression_on_fixture(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(game_config.features, "state_progression", True)
    # Tier-3 exposure is above the roll floor; pin the roll high so it accrues
    # progression without promoting (which would reset the counter mid-test).
    monkeypatch.setattr(state_exposure.random, "random", lambda: 1.0)


async def _room(
    session,
    vault,
    *,
    ability: SPECIALEnum = SPECIALEnum.STRENGTH,
    tier: int = 3,
    name: str = "Power Generator",
):
    return await crud.room.create(
        session,
        obj_in=RoomCreate(
            vault_id=vault.id,
            name=name,
            category=RoomTypeEnum.PRODUCTION,
            ability=ability,
            base_cost=100,
            incremental_cost=25,
            t2_upgrade_cost=500,
            t3_upgrade_cost=1500,
            output=10,
            size_min=3,
            size_max=9,
            size=3,
            tier=tier,
            coordinate_x=0,
            coordinate_y=0,
        ),
    )


async def _dweller(session, vault, room, *, race: str, max_health: int = 100):
    attrs: dict = {"race": race}
    if race == "ghoul":
        attrs["state_of_being"] = "sane"
    payload = create_rush_dweller_payload(strength=5, happiness=50) | {
        "max_health": max_health,
        "health": max_health,
        "visual_attributes": attrs,
    }
    dweller = await crud.dweller.create(session, obj_in=DwellerCreate(vault_id=vault.id, **payload), commit=False)
    dweller.room_id = room.id
    session.add(dweller)
    await session.commit()
    await session.refresh(dweller)
    return dweller


async def test_tier_three_post_radiates_a_human_while_the_ghoul_gains_progression(
    async_session, vault, progression_on
) -> None:
    room = await _room(async_session, vault)
    human = await _dweller(async_session, vault, room, race="human")
    ghoul = await _dweller(async_session, vault, room, race="ghoul")

    result = await process_ambient_radiation(
        async_session, vault.id, window_start=START, window_end=START + timedelta(minutes=1)
    )
    await async_session.commit()
    await async_session.refresh(human)
    await async_session.refresh(ghoul)

    assert result == {"dosed": 2}
    assert human.radiation == 6  # 6 rads/min for one minute
    assert ghoul.radiation == 0  # immune: nothing absorbed
    # The pre-immunity dose still counts as exposure: 3 magnitude x 6 rads / 12 reference.
    expected_progression = max(1, round(STATE_PROGRESSION.ghoul_dose_magnitude * 6 / STATE_PROGRESSION.dose_reference))
    assert progression_of(ghoul) == expected_progression


async def test_a_four_second_window_inside_one_minute_applies_nothing(async_session, vault, progression_on) -> None:
    room = await _room(async_session, vault)
    human = await _dweller(async_session, vault, room, race="human")

    result = await process_ambient_radiation(
        async_session, vault.id, window_start=START, window_end=START + timedelta(seconds=4)
    )
    await async_session.refresh(human)

    assert result == {"dosed": 0}
    assert human.radiation == 0


async def test_a_sixty_second_window_applies_one_minute_once(async_session, vault, progression_on) -> None:
    room = await _room(async_session, vault)
    human = await _dweller(async_session, vault, room, race="human")

    result = await process_ambient_radiation(
        async_session, vault.id, window_start=START, window_end=START + timedelta(minutes=1)
    )
    await async_session.commit()
    await async_session.refresh(human)

    assert result == {"dosed": 1}
    assert human.radiation == 6


async def test_a_ten_minute_window_is_capped_to_max_minutes_per_tick(async_session, vault, progression_on) -> None:
    room = await _room(async_session, vault)
    human = await _dweller(async_session, vault, room, race="human")

    await process_ambient_radiation(
        async_session, vault.id, window_start=START, window_end=START + timedelta(minutes=10)
    )
    await async_session.commit()
    await async_session.refresh(human)

    assert human.radiation == 6 * game_config.glow.max_minutes_per_tick


async def test_a_non_strength_room_is_ignored(async_session, vault, progression_on) -> None:
    reactor = await _room(async_session, vault)
    diner = await _room(async_session, vault, ability=SPECIALEnum.AGILITY, name="Diner")
    reactor_worker = await _dweller(async_session, vault, reactor, race="human")
    diner_worker = await _dweller(async_session, vault, diner, race="human")

    result = await process_ambient_radiation(
        async_session, vault.id, window_start=START, window_end=START + timedelta(minutes=1)
    )
    await async_session.commit()
    await async_session.refresh(reactor_worker)
    await async_session.refresh(diner_worker)

    assert result == {"dosed": 1}
    assert reactor_worker.radiation == 6
    assert diner_worker.radiation == 0


async def test_a_dweller_listed_in_two_rooms_is_dosed_once(async_session, vault, progression_on) -> None:
    room = await _room(async_session, vault)
    human = await _dweller(async_session, vault, room, race="human")
    duplicate = SimpleNamespace(ability=SPECIALEnum.STRENGTH, tier=3, dwellers=[human])

    with patch.object(
        ambient_radiation_tick.crud.room,
        "get_occupied_rooms",
        new_callable=AsyncMock,
        return_value=[duplicate, duplicate],
    ):
        result = await process_ambient_radiation(
            async_session, vault.id, window_start=START, window_end=START + timedelta(minutes=1)
        )
    await async_session.commit()
    await async_session.refresh(human)

    assert result == {"dosed": 1}
    assert human.radiation == 6


async def test_flag_off_returns_zero_and_leaves_rows_untouched(async_session, vault, monkeypatch) -> None:
    monkeypatch.setattr(game_config.features, "state_progression", False)
    room = await _room(async_session, vault)
    human = await _dweller(async_session, vault, room, race="human")
    ghoul = await _dweller(async_session, vault, room, race="ghoul")

    with patch.object(ambient_radiation_tick.crud.room, "get_occupied_rooms", new_callable=AsyncMock) as read:
        result = await process_ambient_radiation(
            async_session, vault.id, window_start=START, window_end=START + timedelta(minutes=10)
        )
    await async_session.commit()
    await async_session.refresh(human)
    await async_session.refresh(ghoul)

    assert result == {"dosed": 0}
    read.assert_not_called()
    assert human.radiation == 0
    assert progression_of(ghoul) == 0
