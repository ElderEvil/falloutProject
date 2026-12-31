"""Terrain helpers shared by spatial movement and discovery placement.

Registry space is 0-100, x east / y south; the snapshot stores terrain row-major as
terrain[y * width + x] in the same orientation (no flip). Frontend fog radii are counted
in snapshot tiles — use reveal_radius_registry to translate. The fog mask (explored_mask) is the
one source for what a vault has explored: the map serves it and routing reads it.
"""

from __future__ import annotations

import itertools
import math
from typing import TYPE_CHECKING

from app.utils.places import WORLD_SCALE

if TYPE_CHECKING:
    from typing import Protocol

    class TerrainSnapshot(Protocol):
        """The subset of a world snapshot these helpers read."""

        config: dict
        terrain: list[str]


#: Fog reveal radii, in snapshot tiles: around the home vault, a known place, and a trail point.
HOME_REVEAL_TILES = 8
SITE_REVEAL_TILES = 7
TRAIL_REVEAL_TILES = 4

#: Registry-space distance within which a dispatch counts as arrived.
ARRIVAL_RADIUS = 2.0


def segment_passes_near(
    start: tuple[float, float], end: tuple[float, float], point: tuple[float, float], radius: float
) -> bool:
    """True when a point lies within radius of the segment, endpoints included; catches
    arrivals an endpoint-only check would leapfrog over long offline catch-ups.
    """
    segment_dx, segment_dy = end[0] - start[0], end[1] - start[1]
    length_sq = segment_dx * segment_dx + segment_dy * segment_dy
    if length_sq == 0:
        closest = start
    else:
        t = ((point[0] - start[0]) * segment_dx + (point[1] - start[1]) * segment_dy) / length_sq
        t = min(1.0, max(0.0, t))
        closest = (start[0] + segment_dx * t, start[1] + segment_dy * t)
    return (point[0] - closest[0]) ** 2 + (point[1] - closest[1]) ** 2 <= radius * radius


def path_passes_near(points: list[tuple[float, float]], target: tuple[float, float], radius: float) -> bool:
    """True when a target lies within *radius* of a traveled path or its endpoints."""
    if not points:
        return False
    if len(points) == 1:
        px, py = points[0]
        return (target[0] - px) ** 2 + (target[1] - py) ** 2 <= radius * radius
    return any(segment_passes_near(points[i - 1], points[i], target, radius) for i in range(1, len(points)))


def heading_to(origin: tuple[float, float], target: tuple[float, float]) -> float:
    """Compass heading from origin toward target (0=N, 90=E), matching the map bearing math."""
    dx, dy = target[0] - origin[0], target[1] - origin[1]
    if dx == 0 and dy == 0:
        return 0.0
    return round((math.degrees(math.atan2(dx, -dy)) + 360) % 360, 2)


def reveal_radius_registry(snapshot: TerrainSnapshot, tiles: int) -> float:
    """Registry-space distance equivalent to a fog reveal radius of *tiles*."""
    return tiles * (100.0 / snapshot.config["width"])


def tile_index(snapshot: TerrainSnapshot, x: float, y: float) -> tuple[int, int]:
    width = snapshot.config["width"]
    height = snapshot.config["height"]
    return (
        min(width - 1, max(0, int(x / 100 * width))),
        min(height - 1, max(0, int(y / 100 * height))),
    )


# Impassable terrain: water in every world, and the mountain ranges of generator v2.
BLOCKED = frozenset({"water", "mountains"})


def is_blocked(snapshot: TerrainSnapshot, x: float, y: float) -> bool:
    """True when a registry position is out of bounds, on water or on a mountain."""
    if not (0 <= x <= 100 and 0 <= y <= 100):
        return True
    width = snapshot.config["width"]
    tx, ty = tile_index(snapshot, x, y)
    return snapshot.terrain[ty * width + tx] in BLOCKED


def nearest_land(snapshot: TerrainSnapshot, x: float, y: float) -> tuple[float, float]:
    """Nearest passable tile centre to a registry position (spiral search)."""
    width = snapshot.config["width"]
    height = snapshot.config["height"]
    tx, ty = tile_index(snapshot, x, y)
    for radius in range(max(width, height)):
        for dx in range(-radius, radius + 1):
            for dy in range(-radius, radius + 1):
                if max(abs(dx), abs(dy)) != radius:
                    continue
                nx, ny = tx + dx, ty + dy
                if 0 <= nx < width and 0 <= ny < height and snapshot.terrain[ny * width + nx] not in BLOCKED:
                    return ((nx + 0.5) * 100 / width, (ny + 0.5) * 100 / height)
    return (x, y)


def wire_to_tile(coord: float, tiles: int) -> int:
    """Wire coordinate (0-160) to the atlas tile whose centre is nearest, clamped to the grid."""
    return min(tiles - 1, max(0, math.floor(coord / WORLD_SCALE / 100 * tiles)))


def explored_mask(
    *,
    tiles: int,
    home: tuple[float, float] | None,
    known: list[tuple[float, float]],
    trail_points: list[tuple[float, float]],
    travel_routes: list[list[tuple[float, float]]],
) -> bytearray:
    """Fog of war in wire coordinates, row-major, 1 = explored, derived from discovery state only.

    A tile is explored within reveal range of the home vault, a known place, or a trail point. Movement
    trails also reveal the segments between consecutive points, so a long catch-up advance cannot leave an
    unexplored midpoint; legacy discovery hops only reveal their own circles.
    """
    mask = bytearray(tiles * tiles)

    def reveal(cx: int, cy: int, radius: int) -> None:
        for dy in range(-radius, radius + 1):
            for dx in range(-radius, radius + 1):
                x, y = cx + dx, cy + dy
                if dx * dx + dy * dy <= radius * radius and 0 <= x < tiles and 0 <= y < tiles:
                    mask[y * tiles + x] = 1

    def reveal_at(point: tuple[float, float], radius: int) -> None:
        reveal(wire_to_tile(point[0], tiles), wire_to_tile(point[1], tiles), radius)

    if home is not None:
        reveal_at(home, HOME_REVEAL_TILES)
    for point in known:
        reveal_at(point, SITE_REVEAL_TILES)
    # Trails take many small steps and runs retrace the same ground, so each tile is revealed around once.
    walked = {(wire_to_tile(x, tiles), wire_to_tile(y, tiles)) for x, y in trail_points}
    for route in travel_routes:
        stops = [(wire_to_tile(x, tiles), wire_to_tile(y, tiles)) for x, y in route]
        for (ax, ay), (bx, by) in itertools.pairwise(stops):
            steps = max(1, math.ceil(math.hypot(bx - ax, by - ay)))
            walked.update(
                (math.floor(ax + (bx - ax) * i / steps + 0.5), math.floor(ay + (by - ay) * i / steps + 0.5))
                for i in range(steps + 1)
            )
    for cx, cy in walked:
        reveal(cx, cy, TRAIL_REVEAL_TILES)
    return mask
