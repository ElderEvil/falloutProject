"""Growing the atlas chunk by chunk must keep old land intact and new land believable."""

import copy
import itertools
import math
from dataclasses import replace

import pytest

from terrain_atlas import chunks, generator

GROWTH = ((3, 1, None), (3, 2, "sunken-shelf"), (1, 3, None), (2, 3, None), (3, 3, "glass-crater"), (-1, 0, None))


@pytest.fixture(scope="module")
def atlas() -> generator.GeneratedTerrain:
    return generator.generate_terrain(replace(generator.load_blueprint(), width=96, height=96))


@pytest.fixture(scope="module")
def grown(atlas: generator.GeneratedTerrain) -> chunks.ChunkWorld:
    world = chunks.from_atlas(atlas)
    for cx, cy, theme in GROWTH:
        chunks.add_chunk(world, cx, cy, theme)
    return world


def _cells(world: chunks.ChunkWorld) -> dict[tuple[int, int], tuple[float, float]]:
    n = world.cells
    return {
        (cx * n + i % n, cy * n + i // n): (chunk.elevation[i], chunk.water[i])
        for (cx, cy), chunk in world.chunks.items()
        for i in range(n * n)
    }


def _cell(world: chunks.ChunkWorld, point: generator.Point) -> tuple[int, int]:
    return tuple(math.floor(value / chunks.CHUNK_UNITS * world.cells) for value in point)


def test_an_untouched_atlas_survives_the_round_trip(atlas: generator.GeneratedTerrain) -> None:
    whole = chunks.compose(chunks.from_atlas(atlas))
    assert whole["size"] == pytest.approx(100.0)
    assert whole["elevation"] == atlas.elevation
    assert whole["water"] == atlas.water_level
    assert list(whole["biome"]) == atlas.biome
    assert not any(whole["void"])


def test_adding_a_chunk_never_changes_existing_land(atlas: generator.GeneratedTerrain) -> None:
    world = chunks.from_atlas(atlas)
    chunks.add_chunk(world, 1, 3)
    before = copy.deepcopy(world)
    chunks.add_chunk(world, 2, 3, "red-mesas")
    assert {key: world.chunks[key] for key in before.chunks} == before.chunks
    for name in ("places", "roads", "rivers", "junctions"):
        assert getattr(world, name)[: len(getattr(before, name))] == getattr(before, name)


def test_the_same_recipe_grows_the_same_world(atlas: generator.GeneratedTerrain, grown: chunks.ChunkWorld) -> None:
    again = chunks.from_atlas(atlas)
    for cx, cy, theme in GROWTH:
        chunks.add_chunk(again, cx, cy, theme)
    assert again == grown


def test_seams_are_no_rougher_than_the_land_around_them(grown: chunks.ChunkWorld) -> None:
    cells, n = _cells(grown), grown.cells
    seam, inside = [], []
    for (x, y), (height, _) in cells.items():
        for near in ((x + 1, y), (x, y + 1)):
            if near not in cells:
                continue
            a, b = (x // n, y // n), (near[0] // n, near[1] // n)
            if a != b and not {a, b} <= set(itertools.product(range(3), repeat=2)):
                seam.append(abs(cells[near][0] - height))
            elif a == b:
                inside.append(abs(cells[near][0] - height))
    assert sum(seam) / len(seam) < 2 * sum(inside) / len(inside)
    assert max(seam) <= max(inside)


def test_new_rivers_run_downhill_and_end_in_water_or_at_the_map_edge(
    atlas: generator.GeneratedTerrain, grown: chunks.ChunkWorld
) -> None:
    cells = _cells(grown)
    rivers = grown.rivers[len(atlas.rivers) :]
    mouths = {_cell(grown, point) for river in rivers for point in river.points[:-1]}
    assert rivers
    for river in rivers:
        path = [_cell(grown, point) for point in river.points]
        levels = [max(*cells[cell], grown.blueprint.sea_level) for cell in path]
        assert all(b <= a + 1e-9 for a, b in itertools.pairwise(levels)), (path, levels)
        x, y = path[-1]
        at_edge = any(near not in cells for near in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)))
        assert cells[path[-1]][1] > 0 or path[-1] in mouths or at_edge


def test_a_river_that_left_the_map_continues_in_the_new_chunk(atlas: generator.GeneratedTerrain) -> None:
    world = chunks.from_atlas(atlas)
    n = world.cells
    exits = dict(world.exits)
    assert exits
    (x, y), _ = max(exits.items(), key=lambda item: item[1])
    step = (1, 0) if x == 3 * n - 1 else (-1, 0) if x == 0 else (0, 1) if y == 3 * n - 1 else (0, -1)
    chunks.add_chunk(world, (x + step[0]) // n, (y + step[1]) // n)
    assert (x, y) not in world.exits
    assert (x, y) in {_cell(world, river.points[0]) for river in world.rivers[len(atlas.rivers) :]}


def test_lakes_never_stand_above_their_dry_shore(grown: chunks.ChunkWorld) -> None:
    cells, n = _cells(grown), grown.cells
    for (x, y), (_, water) in cells.items():
        if water and (x // n, y // n) in grown.themes:
            for near in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                assert near not in cells or cells[near][1] or cells[near][0] >= water - generator.WATER_EPS


def test_a_crater_holds_a_lake(grown: chunks.ChunkWorld) -> None:
    n = grown.cells
    assert grown.chunks[3, 3].water[n // 2 * n + n // 2] > 0
    assert [region_id for region_id, _, _ in grown.craters] == ["glass-crater-3-3"]


def test_new_places_are_dry_unique_and_connected(atlas: generator.GeneratedTerrain, grown: chunks.ChunkWorld) -> None:
    cells = _cells(grown)
    new = grown.places[len(atlas.places) :]
    assert len(new) >= 3 * len(GROWTH)
    for items in ([place.blueprint.id for place in grown.places], [road.id for road in grown.roads]):
        assert len(items) == len(set(items))
    names = [place.blueprint.name for place in new]
    assert len(names) == len(set(names))
    assert all(not cells[_cell(grown, (place.x, place.y))][1] for place in new)
    for a, b in itertools.combinations(grown.places, 2):
        if b in new:
            assert math.dist((a.x, a.y), (b.x, b.y)) >= 2.1

    known = {place.blueprint.id: (place.x, place.y) for place in grown.places} | dict(grown.junctions)
    reached, links = {"home"}, {}
    for road in grown.roads:
        assert math.dist(road.points[0], known[road.from_id]) < 1.0
        assert math.dist(road.points[-1], known[road.to_id]) < 1.0
        links.setdefault(road.from_id, []).append(road.to_id)
        links.setdefault(road.to_id, []).append(road.from_id)
    queue = ["home"]
    for node in queue:
        for near in links.get(node, []):
            if near not in reached:
                reached.add(near)
                queue.append(near)
    stranded = [p.blueprint.id for p in new if p.blueprint.role != "cache" and p.blueprint.id not in reached]
    assert len(stranded) <= len(new) // 5  # islands may have no road


def test_bad_requests_are_refused(atlas: generator.GeneratedTerrain) -> None:
    world = chunks.from_atlas(atlas)
    with pytest.raises(ValueError, match="already exists"):
        chunks.add_chunk(world, 1, 1)
    with pytest.raises(ValueError, match="does not touch"):
        chunks.add_chunk(world, 9, 9)
    with pytest.raises(ValueError, match="Unknown theme"):
        chunks.add_chunk(world, 3, 0, "nope")


def test_a_hole_in_the_map_can_be_filled(atlas: generator.GeneratedTerrain) -> None:
    """Land closed in on every side has nowhere to drain but a lake of its own."""
    world = chunks.from_atlas(atlas)
    del world.chunks[1, 1]
    chunks.add_chunk(world, 1, 1, "red-mesas")
    assert any(world.chunks[1, 1].water)


@pytest.mark.parametrize(("theme", "at_least"), [("sunken-shelf", 0.35), ("drowned-suburb", 0.2)])
def test_wet_themes_flood_even_beside_high_ground(
    atlas: generator.GeneratedTerrain, theme: str, at_least: float
) -> None:
    world = chunks.from_atlas(atlas)
    chunks.add_chunk(world, 1, 3, "red-mesas")
    chunks.add_chunk(world, 2, 3, theme)
    water = world.chunks[2, 3].water
    assert sum(level > 0 for level in water) / len(water) >= at_least


def test_land_types_do_not_meet_along_the_grid(atlas: generator.GeneratedTerrain) -> None:
    """A lake beside dry land has a wandering shore, not one parallel to the chunk border."""
    world = chunks.from_atlas(atlas)
    chunks.add_chunk(world, 1, 3, "sunken-shelf")
    n, water = world.cells, world.chunks[1, 3].water
    shore = [next((y for y in range(n) if water[y * n + x] > 0), n) for x in range(n)]
    assert max(shore) - min(shore) > n // 5


def test_a_picked_theme_fits_the_biomes_on_its_border(atlas: generator.GeneratedTerrain) -> None:
    themes = chunks.load_themes()
    names = {*atlas.blueprint.biomes, "water"}
    assert all(theme.beside and set(theme.beside) <= names for theme in themes.values())
    for biome, name in enumerate(atlas.blueprint.biomes):
        world = chunks.from_atlas(atlas)
        edge = world.chunks[2, 1]
        edge.biome[:] = [biome] * len(edge.biome)
        edge.water[:] = [0.0] * len(edge.water)
        assert name in themes[chunks._pick_theme(world, 3, 1, themes)].beside


def test_two_rivers_can_enter_a_new_chunk_through_the_same_corner(atlas: generator.GeneratedTerrain) -> None:
    world = chunks.from_atlas(atlas)
    n = world.cells
    chunks.add_chunk(world, -1, 0)
    corner = [(-1, 0), (0, -1)]  # both touch the cell (-1, -1)
    chunks.add_chunk(world, 0, -1)
    for exit_cell in corner:
        world.exits[exit_cell] = float(n * n)
    before = len(world.rivers)
    chunks.add_chunk(world, -1, -1)
    starts = {_cell(world, river.points[0]) for river in world.rivers[before:]}
    assert starts >= set(corner)


def test_a_chunk_ringed_by_every_theme_still_gets_one(atlas: generator.GeneratedTerrain) -> None:
    world = chunks.from_atlas(atlas)
    themes = list(chunks.load_themes())
    ring = [(3, 1), (3, 2), (3, 3), (4, 1), (4, 3), (5, 1), (5, 2)]
    for (cx, cy), theme in zip(ring, themes, strict=True):
        chunks.add_chunk(world, cx, cy, theme)
    chunks.add_chunk(world, 4, 2)
    assert world.themes[4, 2] in themes


def test_place_names_stay_unique_however_often_a_theme_repeats(atlas: generator.GeneratedTerrain) -> None:
    world = chunks.from_atlas(atlas)
    for cx, cy in ((3, 1), (3, 2), (3, 3), (4, 3), (4, 2), (4, 1), (5, 1), (5, 2)):
        chunks.add_chunk(world, cx, cy, "red-mesas")
    names = [place.blueprint.name for place in world.places]
    assert len(names) == len(set(names))
