"""An inactive world's proposed placements must never change player data."""

import math
import re
from itertools import combinations, starmap

import pytest
from sqlalchemy import event
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import PlaceKindEnum
from app.models.world_location import WorldLocation
from app.models.world_snapshot import WorldSnapshot
from app.services.catalog_service import load_expedition_sites
from app.services.map.world_generation import WORLD_ID
from app.services.world_placement_service import placement_report
from app.services.world_snapshot_service import active_version
from app.utils.exceptions import ResourceNotFoundException, ValidationException
from app.utils.vault_slots import all_slot_coords

pytestmark = pytest.mark.asyncio


def _world() -> WorldSnapshot:
    return WorldSnapshot(
        world_id=WORLD_ID,
        generator_version=3,
        seed="placement",
        recipe_fingerprint="fixture",
        snapshot_checksum="fixture",
        config={"width": 100, "height": 100},
        terrain=["wasteland"] * 10_000,
    )


async def test_only_blocked_positions_move_and_report_is_read_only(async_session: AsyncSession) -> None:
    world = _world()
    world.terrain[62 * 100 + 62] = "water"  # slot 0
    world.terrain[25 * 100 + 30] = "mountains"  # Red Rocket
    world.terrain[9899] = world.terrain[9998] = "water"  # isolate the southeast corner
    npc = WorldLocation(
        name="Vault 77",
        normalized_name="vault 77",
        kind=PlaceKindEnum.VAULT,
        source="seed",
        vault_number=77,
        coord_x=99.5,
        coord_y=99.5,
    )
    home = WorldLocation(
        name="Vault 1",
        normalized_name="vault 1",
        kind=PlaceKindEnum.VAULT,
        vault_number=1,
        coord_x=62,
        coord_y=62,
    )
    async_session.add_all([world, home, npc])
    await async_session.flush()
    before = [row.model_dump(mode="json") for row in (world, home, npc)]

    def forbid_commit(*_args: object) -> None:
        pytest.fail("placement report tried to commit")

    event.listen(async_session.sync_session, "before_commit", forbid_commit)
    try:
        report = await placement_report(async_session, 3)
    finally:
        event.remove(async_session.sync_session, "before_commit", forbid_commit)

    assert "slot 0 (water)" in report
    assert "slot 1 (" not in report
    assert "site red_rocket (mountains)" in report
    assert "NPC vault Vault 77" in report
    assert "(cut off)" in report
    assert f"Checked {len(all_slot_coords()) + len(load_expedition_sites()) + 1} | blocked 3" in report
    assert not async_session.dirty
    for row in (world, home, npc):
        await async_session.refresh(row)
    assert [row.model_dump(mode="json") for row in (world, home, npc)] == before


async def test_competing_places_reserve_valid_tiles_first(async_session: AsyncSession) -> None:
    world = _world()
    world.terrain[0] = "water"
    async_session.add(world)
    for name, x in [("Beta", 0.5), ("Alpha", 0.5), ("Zed", 1.5)]:
        async_session.add(WorldLocation(name=name, normalized_name=name.lower(), coord_x=x, coord_y=0.5))
    await async_session.flush()
    report = await placement_report(async_session, 3)
    assert report == await placement_report(async_session, 3)
    _, first, second, totals = report.splitlines()
    assert "Alpha" in first
    assert "-> (0.5000, 1.5000)" in first
    assert "Beta" in second
    assert "-> (1.5000, 1.5000)" in second
    assert "blocked 2 | average move 1.2071 | maximum move 1.4142" in totals


async def test_no_moves_and_no_implicit_generation(async_session: AsyncSession) -> None:
    with pytest.raises(ValidationException, match="active"):
        await placement_report(async_session, active_version())
    with pytest.raises(ResourceNotFoundException):
        await placement_report(async_session, 3)
    async_session.add(_world())
    await async_session.flush()
    assert "blocked 0 | average move 0.0000 | maximum move 0.0000" in await placement_report(async_session, 3)


async def test_moved_vaults_keep_todays_spacing(async_session: AsyncSession) -> None:
    world = _world()
    for cell in range(10_000):
        if cell % 100 < 20:
            world.terrain[cell] = "water"  # pushes a whole strip of vaults onto the same shore
    async_session.add(world)
    await async_session.flush()
    report = await placement_report(async_session, 3)

    slots = dict(enumerate(all_slot_coords()))
    spacing = min(starmap(math.dist, combinations(slots.values(), 2)))
    moves = re.findall(r"^slot (\d+) .*-> \(([\d.]+), ([\d.]+)\)", report, re.MULTILINE)
    assert len(moves) > 10
    slots.update({int(slot): (float(x), float(y)) for slot, x, y in moves})
    assert min(starmap(math.dist, combinations(slots.values(), 2))) >= spacing - 0.001
