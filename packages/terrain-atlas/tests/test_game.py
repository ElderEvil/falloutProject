"""The game must be able to walk the world the generator drew."""

import json
from pathlib import Path

import pytest

from terrain_atlas.game import game_world

FIXTURE = Path(__file__).resolve().parents[3] / "frontend/src/modules/map/dev/terrainAtlasFixture.json"


@pytest.fixture(scope="module")
def world() -> dict:
    return game_world(json.loads(FIXTURE.read_text(encoding="utf-8")))


def test_every_place_can_be_walked_to(world: dict) -> None:
    side, terrain = world["width"], world["terrain"]
    assert len(terrain) == len(world["elevation"]) == side * world["height"]
    tiles = {p["id"]: (int(p["x"] / 100 * side), int(p["y"] / 100 * side)) for p in world["places"]}
    reached, queue = {tiles["home"]}, [tiles["home"]]
    while queue:
        x, y = queue.pop()
        for step in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            inside = 0 <= step[0] < side and 0 <= step[1] < side
            if inside and step not in reached and terrain[step[1] * side + step[0]] not in ("water", "mountains"):
                reached.add(step)
                queue.append(step)
    assert [name for name, at in tiles.items() if at not in reached] == []


def test_the_map_keeps_its_seas_ranges_and_woods(world: dict) -> None:
    share = {kind: world["terrain"].count(kind) / len(world["terrain"]) for kind in set(world["terrain"])}
    assert 0.02 < share["water"] < 0.08
    assert share["mountains"] > 0.02
    assert share["forest"] > 0.2
    assert all(0 <= value <= 100 for line in world["rivers"] for point in line for value in point)


def test_footpaths_go_around_missing_chunks() -> None:
    import base64

    layer = base64.b64encode(bytes(81**2))
    world = game_world(
        {
            "width": 81,
            "seed": "gap",
            "checksum": "test",
            "elevation": layer,
            "water": layer,
            "biome": layer,
            "biomes": ["alpine"],
            "chunks": [{"x": x, "y": y} for x in range(3) for y in range(3) if x != 1 or y == 2],
            "roads": [],
            "rails": [],
            "rivers": [],
            "places": [{"id": str(x), "name": str(x), "role": "town", "x": x / 81 * 100, "y": 0} for x in (26.5, 54.5)],
        }
    )
    assert world["terrain"][27:54] == ["water"] * 27
    assert "hills" in world["terrain"][54 * 81 :]
