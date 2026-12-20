"""Pure tests for the blueprint-guided terrain generation prototype (no DB, no API)."""

import math
from dataclasses import replace

import pytest

from app.services.map import blueprint_terrain as generator


def _small_blueprint(**overrides):
    base = generator.load_blueprint()
    erosion = replace(
        base.erosion,
        droplets_per_cell=0.18,
        steps=10,
        radius=1,
    )
    changes = {
        "width": 48,
        "height": 48,
        "erosion": erosion,
        **overrides,
    }
    return replace(base, **changes)


def test_same_recipe_generates_identical_terrain() -> None:
    blueprint = _small_blueprint()
    first = generator.generate_terrain(blueprint)
    second = generator.generate_terrain(blueprint)

    assert first.checksum == second.checksum
    assert first.elevation == second.elevation
    assert first.water_level == second.water_level
    assert first.biome == second.biome
    assert [river.points for river in first.rivers] == [river.points for river in second.rivers]


def test_changing_the_seed_changes_the_world() -> None:
    first = generator.generate_terrain(_small_blueprint())
    second = generator.generate_terrain(_small_blueprint(seed="different-seed"))
    assert first.checksum != second.checksum
    assert first.elevation != second.elevation


def test_region_blueprints_shape_relief_and_cover_every_cell() -> None:
    blueprint = _small_blueprint()
    world = generator.generate_terrain(blueprint)
    means = {region.id: world.region_summaries[region.id].mean_elevation for region in blueprint.regions}

    assert list(means) == [region.id for region in blueprint.regions]
    assert means["juniper"] > means["ashen"] > means["saltmarsh"]
    assert all(0.0 < value < 1.0 for value in means.values())
    assert all(math.isfinite(value) for value in world.elevation)


def test_hydrology_produces_water_and_rivers() -> None:
    world = generator.generate_terrain(_small_blueprint())
    assert world.stats["water_cells"] > 0
    assert world.stats["land_cells"] > 0
    assert world.rivers
    for river in world.rivers:
        assert river.width > 0
        for x, y in river.points:
            assert 0 <= x <= 100
            assert 0 <= y <= 100


def test_places_snap_to_dry_ground_and_routes_use_their_endpoints() -> None:
    blueprint = _small_blueprint()
    world = generator.generate_terrain(blueprint)
    places = {place.blueprint.id: place for place in world.places}
    assert set(places) == {place.id for place in blueprint.places}
    for place in world.places:
        assert place.elevation > blueprint.sea_level
        cell_x = min(blueprint.width - 1, int(place.x / 100 * blueprint.width))
        cell_y = min(blueprint.height - 1, int(place.y / 100 * blueprint.height))
        index = cell_y * blueprint.width + cell_x
        assert world.water_level[index] == 0.0

    assert len(world.roads) == len(blueprint.road_links)
    for route in world.roads:
        start = places[route.from_id]
        end = places[route.to_id]
        assert route.points[0] == (start.x, start.y)
        assert route.points[-1] == (end.x, end.y)
        assert route.length > 0
    for route in world.rails:
        assert len(route.points) >= 2


def test_a_recipe_with_uncovered_cells_fails_loudly() -> None:
    blueprint = _small_blueprint()
    broken = replace(blueprint, regions=blueprint.regions[:-1])
    with pytest.raises(ValueError, match="do not cover cell"):
        generator.generate_terrain(broken)


def test_erosion_changes_relief_but_stays_in_bounds() -> None:
    blueprint = _small_blueprint()
    eroded = generator.generate_terrain(blueprint)
    uneroded = generator.generate_terrain(replace(blueprint, erosion=replace(blueprint.erosion, droplets_per_cell=0.0)))
    assert eroded.elevation != uneroded.elevation
    assert all(0.0 <= value <= 0.99 for value in eroded.elevation)


def test_bridge_spans_wrap_contiguous_crossings_with_abutments() -> None:
    # 5x1 row: cells 0 and 4 dry, cells 1-3 crossing; a bridge must include the
    # adjacent land cells as abutments and then stop at the next dry cell.
    crossing = bytearray([0, 0, 1, 1, 0])
    spans = generator._bridge_spans([0, 1, 2, 3, 4], 5, 1, crossing)
    assert len(spans) == 1
    assert spans[0] == ((30.0, 50.0), (50.0, 50.0), (70.0, 50.0), (90.0, 50.0))
    assert generator._bridge_spans([0, 1, 2], 5, 1, bytearray([0, 0, 0])) == ()
