"""Turn an exported world into the flat map data the game stores and travels over.

The game keeps a coarse grid of six terrain types plus river and road lines, in a 0..100 square. Water and
mountains cannot be crossed there, so high ground stays passable wherever a road or a place needs it.
"""

from __future__ import annotations

import base64
import heapq
from collections import Counter
from typing import Any

ROAD_KINDS = {
    "highway": "highway",
    "regional": "highway",
    "local": "country",
    "trail": "country",
    "rail": "railroad",
}
TILES_PER_CHUNK = 27  # close to the game's 80 tiles across the first three chunks
TERRAIN = {
    "alpine": "mountains",
    "rock": "hills",
    "marsh": "forest",
    "forest": "forest",
    "shore": "wasteland",
    "grassland": "wasteland",
    "scrub": "wasteland",
    "badlands": "wasteland",
}


def _open_footpaths(terrain: list[str], tiles: int, places: list[int]) -> None:
    """Make every place walkable from the first, crossing as little water and as few mountains as possible."""
    cost = {"mountains": 20, "water": 60}
    best, came = {places[0]: 0}, {}
    heap = [(0, places[0])]
    while heap:
        spent, cell = heapq.heappop(heap)
        if spent > best[cell]:
            continue
        x, y = cell % tiles, cell // tiles
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            near = ny * tiles + nx
            if 0 <= nx < tiles and 0 <= ny < tiles and terrain[near] != "void":
                total = spent + cost.get(terrain[near], 1)
                if total < best.get(near, total + 1):
                    best[near], came[near] = total, cell
                    heapq.heappush(heap, (total, near))
    for cell in places:
        while cell in came:
            if terrain[cell] in cost:
                terrain[cell] = "hills"
            cell = came[cell]


def game_world(world: dict[str, Any]) -> dict[str, Any]:
    """Map data for an exported world (see scripts/export_terrain_prototype.py)."""
    cells, size = world["width"], world.get("size", 100)
    # A world that never grew leaves its size and chunks out.
    chunks = world.get("chunks") or [{"x": x, "y": y} for x in range(3) for y in range(3)]
    tiles = round(size * 3 / 100) * TILES_PER_CHUNK
    elevation, water, biome = (base64.b64decode(world[name]) for name in ("elevation", "water", "biome"))
    corner_x, corner_y = (min(chunk[axis] for chunk in chunks) for axis in ("x", "y"))
    land = {(chunk["x"] - corner_x, chunk["y"] - corner_y) for chunk in chunks}

    def scaled(points: list[list[float]]) -> list[list[float]]:
        return [[round(value / size * 100, 3) for value in point] for point in points]

    def tile(x: float, y: float) -> int:
        column, row = (min(tiles - 1, max(0, int(value / size * tiles))) for value in (x, y))
        return row * tiles + column

    needed = {tile(place["x"], place["y"]) for place in world["places"]}
    for route in world["roads"]:
        for (ax, ay), (bx, by) in zip(route["points"], route["points"][1:], strict=False):
            steps = max(1, round(max(abs(bx - ax), abs(by - ay)) / size * tiles * 4))
            needed |= {tile(ax + (bx - ax) * i / steps, ay + (by - ay) * i / steps) for i in range(steps + 1)}

    terrain, heights = [], []
    for row in range(tiles):
        for column in range(tiles):
            index = row * tiles + column
            covered = [
                y * cells + x
                for y in range(row * cells // tiles, (row + 1) * cells // tiles)
                for x in range(column * cells // tiles, (column + 1) * cells // tiles)
            ]
            heights.append(sum(elevation[cell] for cell in covered) // len(covered))
            if (column // TILES_PER_CHUNK, row // TILES_PER_CHUNK) not in land:
                kind = "void"  # nothing is there yet, so nobody may walk there
            elif index not in needed and sum(water[cell] > 0 for cell in covered) * 2 > len(covered):
                kind = "water"
            else:
                kind = TERRAIN[world["biomes"][Counter(biome[cell] for cell in covered).most_common(1)[0][0]]]
                if kind == "mountains" and index in needed:
                    kind = "hills"
            terrain.append(kind)
    _open_footpaths(terrain, tiles, [tile(place["x"], place["y"]) for place in world["places"]])
    return {
        "seed": world["seed"],
        "checksum": world["checksum"],
        "size": size,
        "width": tiles,
        "height": tiles,
        "terrain": ["water" if kind == "void" else kind for kind in terrain],
        "elevation": heights,
        "rivers": [scaled(river["points"]) for river in world["rivers"]],
        "roads": [
            {
                "id": route["id"],
                "kind": ROAD_KINDS.get(route["roadClass"], "railroad"),
                "points": scaled(route["points"]),
            }
            for route in (*world["roads"], *world["rails"])
        ],
        "places": [
            {"id": p["id"], "name": p["name"], "role": p["role"], "x": p["x"] / size * 100, "y": p["y"] / size * 100}
            for p in world["places"]
        ],
        "images": {"ground": "ground.webp", "places": "places.webp"},
    }
