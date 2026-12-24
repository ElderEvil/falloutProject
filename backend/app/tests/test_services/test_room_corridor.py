"""Corridor: a 3-unit slot reservation that converts in place into a real room."""

from uuid import UUID

import pytest
from sqlalchemy import update

from app import crud
from app.core.event_bus import GameEvent, event_bus
from app.models.room import Room
from app.models.vault import Vault
from app.schemas.dweller import DwellerCreate
from app.schemas.room import RoomBuild, RoomCreate
from app.services.room_assignment_policy import validate_room_assignment
from app.services.room_service import room_service
from app.tests.factory.dwellers import create_rush_dweller_payload
from app.tests.test_services._transaction_helpers import fail_sql
from app.utils.exceptions import ValidationException, VaultOperationException
from app.utils.room_rules import room_refund
from app.utils.static_data import game_data_store


async def _seed(session, vault, name: str, coordinate_x: int, coordinate_y: int = 0, **overrides) -> Room:
    template = game_data_store.get_room(name)
    assert template is not None
    data = (
        template.model_dump()
        | {
            "vault_id": vault.id,
            "coordinate_x": coordinate_x,
            "coordinate_y": coordinate_y,
            "capacity": 0 if name == "Corridor" else None,
        }
        | overrides
    )
    return await crud.room.create(session, obj_in=RoomCreate(**data))


async def _rich_vault(session, vault):
    vault.bottle_caps = 10_000
    session.add(vault)
    await session.commit()
    await session.refresh(vault)
    return vault


async def _build(session, vault, name: str, x: int, y: int = 0) -> Room:
    return await room_service.build_room(
        session, RoomBuild(vault_id=vault.id, room_name=name, coordinate_x=x, coordinate_y=y)
    )


async def _caps(session, vault) -> int:
    await session.refresh(vault)
    return vault.bottle_caps


async def test_corridor_reserves_its_slot_and_keeps_the_row_buildable(async_session, vault):
    await _rich_vault(async_session, vault)
    await _seed(async_session, vault, "Elevator", coordinate_x=0)
    await _seed(async_session, vault, "Power Generator", coordinate_x=1, capacity=30, output=10)
    corridor = await _build(async_session, vault, "Corridor", x=4)
    assert (corridor.size, corridor.segment_count, corridor.capacity, corridor.tier) == (3, 1, 0, 1)
    assert corridor.name == "Corridor"

    # The corridor occupies 4..6 for placement, so the next slot at 7 touches it.
    next_room = await _build(async_session, vault, "Power Generator", x=7)
    assert next_room.coordinate_x == 7


@pytest.mark.parametrize("legacy", [False, True], ids=["three-units", "legacy-one-unit"])
async def test_corridor_price_refund_and_neighbours_do_not_depend_on_its_stored_width(async_session, vault, legacy):
    """Rows from the previous release keep a 1-unit footprint and must behave the same."""
    await _rich_vault(async_session, vault)
    await _seed(async_session, vault, "Elevator", coordinate_x=0)
    await _seed(async_session, vault, "Power Generator", coordinate_x=1, capacity=30, output=10)
    footprint = {"size": 1, "size_min": 1, "size_max": 1} if legacy else {}
    corridor = await _seed(async_session, vault, "Corridor", coordinate_x=4, **footprint)
    assert room_refund(corridor) == 62

    with pytest.raises(VaultOperationException, match="overlaps Corridor"):
        await _build(async_session, vault, "Diner", x=6)
    before = await _caps(async_session, vault)
    second = await _build(async_session, vault, "Corridor", x=7)
    assert second.size == 3
    assert await _caps(async_session, vault) == before - 125

    converted = await room_service.convert_room(async_session, corridor.id, "Diner")
    assert (converted.size, converted.size_min, converted.size_max) == (3, 3, 9)


async def test_conversion_charges_target_price_minus_corridor_refund(async_session, vault):
    await _rich_vault(async_session, vault)
    await _seed(async_session, vault, "Elevator", coordinate_x=0)
    await _seed(async_session, vault, "Power Generator", coordinate_x=1, capacity=30, output=10)
    corridor = await _build(async_session, vault, "Corridor", x=4)
    refund = room_refund(corridor)
    before = await _caps(async_session, vault)

    converted = await room_service.convert_room(async_session, corridor.id, "Diner")

    assert converted.id == corridor.id
    assert (converted.name, converted.size, converted.tier, converted.coordinate_x) == ("Diner", 3, 1, 4)
    assert converted.capacity
    assert converted.output
    assert await _caps(async_session, vault) == before - (100 - refund)


async def test_conversion_charges_from_the_locked_vault_row(async_session, vault):
    await _rich_vault(async_session, vault)
    await _seed(async_session, vault, "Elevator", coordinate_x=0)
    await _seed(async_session, vault, "Power Generator", coordinate_x=1, capacity=30, output=10)
    corridor = await _build(async_session, vault, "Corridor", x=4)
    refund = room_refund(corridor)
    before = await _caps(async_session, vault)
    await async_session.execute(
        update(Vault)
        .where(Vault.id == vault.id)
        .values(bottle_caps=before + 700)
        .execution_options(synchronize_session=False)
    )

    await room_service.convert_room(async_session, corridor.id, "Diner")

    assert await _caps(async_session, vault) == before + 700 - (100 - refund)


async def test_conversion_merges_with_an_adjacent_identical_room(async_session, vault):
    await _rich_vault(async_session, vault)
    await _seed(async_session, vault, "Elevator", coordinate_x=0)
    await _seed(async_session, vault, "Power Generator", coordinate_x=1, capacity=30, output=10)
    corridor = await _build(async_session, vault, "Corridor", x=4)
    neighbor = await _build(async_session, vault, "Diner", x=7)

    converted = await room_service.convert_room(async_session, corridor.id, "Diner")

    assert converted.id == corridor.id
    assert converted.size == 6
    assert await crud.room.get_or_none(async_session, neighbor.id) is None


async def test_conversion_rejects_non_corridors_and_unknown_targets(async_session, vault):
    await _rich_vault(async_session, vault)
    await _seed(async_session, vault, "Elevator", coordinate_x=0)
    power = await _seed(async_session, vault, "Power Generator", coordinate_x=1, capacity=30, output=10)
    with pytest.raises(VaultOperationException, match="Only a corridor"):
        await room_service.convert_room(async_session, power.id, "Diner")

    corridor = await _seed(async_session, vault, "Corridor", coordinate_x=4)
    for target in ("Vault Door", "Corridor", "No Such Room"):
        with pytest.raises(VaultOperationException, match="cannot be built"):
            await room_service.convert_room(async_session, corridor.id, target)


async def test_two_corridors_never_merge(async_session, vault):
    await _rich_vault(async_session, vault)
    await _seed(async_session, vault, "Corridor", coordinate_x=4)
    second = await _seed(async_session, vault, "Corridor", coordinate_x=7)
    result = await room_service.merge_adjacent_rooms(async_session, candidate=second)
    assert not result.merged
    assert (await crud.room.get(async_session, second.id)).name == "Corridor"


async def test_corridor_can_be_demolished_mid_row(async_session, vault):
    await _rich_vault(async_session, vault)
    await _seed(async_session, vault, "Power Generator", coordinate_x=0, capacity=30, output=10)
    corridor = await _seed(async_session, vault, "Corridor", coordinate_x=3)
    await _seed(async_session, vault, "Diner", coordinate_x=6, capacity=10, output=10)

    await room_service.destroy_room(async_session, corridor.id)

    assert await crud.room.get_or_none(async_session, corridor.id) is None


async def test_corridor_refuses_dwellers_and_incident_targeting(async_session, vault):
    await _rich_vault(async_session, vault)
    corridor = await _seed(async_session, vault, "Corridor", coordinate_x=4)
    await _seed(async_session, vault, "Power Generator", coordinate_x=1, capacity=30, output=10)
    dweller = await crud.dweller.create(
        async_session, obj_in=DwellerCreate(**create_rush_dweller_payload(), vault_id=vault.id)
    )

    with pytest.raises(ValidationException, match="corridor cannot house"):
        await validate_room_assignment(async_session, dweller, corridor)

    dweller.room_id = corridor.id
    async_session.add(dweller)
    await async_session.commit()
    assert corridor.id not in {room.id for room in await crud.room.get_occupied_rooms(async_session, vault.id)}
    adjacent = await crud.room.get_adjacent_rooms(
        async_session, vault.id, exclude_room_id=UUID(int=0), coord_x=4, coord_y=0
    )
    assert corridor.id not in {room.id for room in adjacent}


async def test_conversion_failure_preserves_corridor_and_caps(async_session, vault):
    await _rich_vault(async_session, vault)
    corridor = await _seed(async_session, vault, "Corridor", coordinate_x=4, size=3)
    vault_id, room_id, before = vault.id, corridor.id, vault.bottle_caps
    built = []

    async def on_built(*args):
        built.append(args)

    def after_charge(sql: str) -> bool:
        return sql.startswith("UPDATE room SET") and vault.bottle_caps < before

    event_bus.subscribe(GameEvent.ROOM_BUILT, on_built)
    try:
        async with fail_sql(async_session, after_charge, "conversion failed"):
            with pytest.raises(RuntimeError, match="conversion failed"):
                await room_service.convert_room(async_session, room_id, "Diner")
    finally:
        event_bus.unsubscribe(GameEvent.ROOM_BUILT, on_built)
        await async_session.rollback()

    assert not built
    assert (await crud.vault.get(async_session, vault_id)).bottle_caps == before
    saved = await crud.room.get(async_session, room_id)
    assert (saved.name, saved.size, saved.coordinate_x) == ("Corridor", 3, 4)
