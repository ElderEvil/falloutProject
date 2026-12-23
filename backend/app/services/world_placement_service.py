"""Preview placement changes on a stored world without changing it or the live registry."""

from __future__ import annotations

import math
from itertools import combinations, starmap
from typing import TYPE_CHECKING, cast

from app.core.enums import PlaceKindEnum
from app.crud.world_location import world_location
from app.crud.world_snapshot import world_snapshot
from app.models.world_snapshot import WorldSnapshot
from app.services.catalog_service import load_expedition_sites
from app.services.map.world_generation import WORLD_ID, TerrainType, _largest_traversable_component
from app.services.world_snapshot_service import active_version
from app.utils import world_terrain
from app.utils.exceptions import ValidationException, ensure_found
from app.utils.road_routes import Point, line_clear
from app.utils.vault_slots import all_slot_coords

if TYPE_CHECKING:
    from sqlmodel.ext.asyncio.session import AsyncSession


async def placement_report(db_session: AsyncSession, version: int) -> str:
    """Reserve existing positions first, then propose moves in stable vault, registry and site order."""
    if version == active_version():
        raise ValidationException(f"World v{version} is active. Choose an inactive version.")
    with db_session.no_autoflush:
        snapshot = ensure_found(
            await world_snapshot.get_version(db_session, world_id=WORLD_ID, generator_version=version),
            WorldSnapshot,
            str(version),
            identifier_type="version",
        )
        registry = await world_location.list_registry(db_session)

    vaults = [(f"slot {index}", point) for index, point in enumerate(all_slot_coords())]
    places = []
    for place in registry:
        # Player home markers mirror the slots already counted above.
        if place.kind == PlaceKindEnum.VAULT and place.source != "seed":
            continue
        kind, group = ("NPC vault", vaults) if place.kind == PlaceKindEnum.VAULT else ("place", places)
        group.append((f"{kind} {place.name} [{place.id}]", (place.coord_x, place.coord_y)))
    places.extend((f"site {site.id}", (site.coord_x, site.coord_y)) for site in load_expedition_sites())
    return _report(snapshot, vaults, places)


def _report(snapshot: WorldSnapshot, vaults: list[tuple[str, Point]], places: list[tuple[str, Point]]) -> str:
    width, height = snapshot.config["width"], snapshot.config["height"]
    land = _largest_traversable_component(cast("list[TerrainType]", snapshot.terrain), width, height)

    def center(cell: int) -> Point:
        return ((cell % width + 0.5) * 100 / width, (cell // width + 0.5) * 100 / height)

    available = {cell: center(cell) for cell in land}
    # A moved vault stays at least as far from every other vault as today's closest two slots are.
    spacing = min(starmap(math.dist, combinations(all_slot_coords(), 2)))
    settled: list[Point] = []
    blocked = []
    positions = [(*vault, True) for vault in vaults] + [(*place, False) for place in places]
    for label, origin, is_vault in positions:
        x, y = world_terrain.tile_index(snapshot, *origin)
        cell = y * width + x
        if cell in land:
            available.pop(cell, None)
            if is_vault:
                settled.append(origin)
            continue
        reason = "cut off" if line_clear(snapshot, origin, center(cell)) else snapshot.terrain[cell]
        blocked.append((label, origin, reason, is_vault))

    lines = [f"World v{snapshot.generator_version} ({width}x{height}) — proposed moves in 0-100 map units"]
    distances = []
    for label, origin, reason, is_vault in blocked:
        free = [
            cell
            for cell, point in available.items()
            if not is_vault or all(math.dist(point, vault) >= spacing for vault in settled)
        ]
        if not free:
            raise ValidationException(f"No free reachable tile for {label}")
        # Equal distances go to the first tile in row-major order.
        nearest = min(free, key=lambda cell: (math.dist(origin, available[cell]), cell))
        target = available.pop(nearest)
        if is_vault:
            settled.append(target)
        distance = math.dist(origin, target)
        distances.append(distance)
        lines.append(
            f"{label} ({reason})  ({origin[0]:.4f}, {origin[1]:.4f}) -> "
            f"({target[0]:.4f}, {target[1]:.4f})  distance {distance:.4f}"
        )
    average = sum(distances) / len(distances) if distances else 0.0
    lines.append(
        f"Checked {len(positions)} | blocked {len(blocked)} | average move {average:.4f} | "
        f"maximum move {max(distances, default=0):.4f}"
    )
    return "\n".join(lines)
