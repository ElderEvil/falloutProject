"""Pure tests for the blueprint-guided terrain generation prototype (no DB, no API)."""

import hashlib
import math
import struct
from dataclasses import replace

import pytest

from terrain_atlas import generator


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
    assert first.placement_checksum == second.placement_checksum
    assert [(place.blueprint.id, place.x, place.y) for place in first.places] == [
        (place.blueprint.id, place.x, place.y) for place in second.places
    ]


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
    assert {place.id for place in blueprint.places} <= set(places)
    for place in world.places:
        assert place.elevation > blueprint.sea_level
        cell_x = min(blueprint.width - 1, int(place.x / 100 * blueprint.width))
        cell_y = min(blueprint.height - 1, int(place.y / 100 * blueprint.height))
        index = cell_y * blueprint.width + cell_x
        assert world.water_level[index] == 0.0

    nodes = {place_id: (place.x, place.y) for place_id, place in places.items()}
    nodes.update(world.junctions)
    assert len(world.roads) >= len(blueprint.road_links)
    for route in world.roads:
        assert route.from_id in nodes
        assert route.to_id in nodes
        start = nodes[route.from_id]
        end = nodes[route.to_id]
        assert route.points[0] == start
        assert route.points[-1] == end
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


def test_span_runs_covers_tunnels_including_abutments() -> None:
    mask = bytearray([0, 0, 1, 1, 0])
    spans = generator._span_runs([0, 1, 2, 3, 4], mask, 5, 1)
    assert len(spans) == 1
    assert spans[0] == ((30.0, 50.0), (50.0, 50.0), (70.0, 50.0), (90.0, 50.0))
    assert generator._span_runs([0, 1, 2], bytearray([0, 0, 0]), 5, 1) == ()


def test_road_switchbacks_add_traverse_only_on_steep_land() -> None:
    width = height = 48
    elevation = [0.3] * (width * height)
    dry = bytearray(width * height)
    for iy in range(height):
        for ix in range(width):
            elevation[iy * width + ix] = 0.3 + ix * 0.04
    points = [(5.0, 50.0), (25.0, 50.0)]
    steep = generator._add_road_switchbacks(points, elevation, dry, width, height, [])
    assert len(steep) > len(points)
    assert any(abs(y - 50.0) > 0.5 for _, y in steep)
    assert steep[0] == points[0]
    assert steep[-1] == points[-1]

    flat = generator._add_road_switchbacks(
        [(5.0, 50.0), (15.0, 50.0)], [0.4] * (width * height), dry, width, height, []
    )
    assert flat == [(5.0, 50.0), (15.0, 50.0)]


def test_rail_straightening_shortcuts_a_bend_while_preserving_endpoints() -> None:
    width, height = 9, 5
    elevation = [0.5] * (width * height)
    crossing = bytearray(width * height)
    tunnels = bytearray(width * height)
    bent = [0, 1, 2, 11, 20, 21, 22]
    straightened = generator._straighten_rail(bent, elevation, crossing, tunnels, width, height)
    assert straightened[0] == bent[0]
    assert straightened[-1] == bent[-1]
    assert len(straightened) < len(bent)


def test_rail_approach_avoids_a_last_minute_hook_around_water() -> None:
    width = height = 24
    cells = [x + width * (3 if 9 <= x < 18 else 2) for x in range(width)]
    crossing = bytearray(width * height)
    crossing[2 * width + 12] = 1
    terrain = ([0.5] * len(crossing), crossing, bytearray(len(crossing)), width, height)

    start, bend, end = generator._straighten_rail(cells, *terrain)

    assert (start, end) == (cells[0], cells[-1])
    assert bend % width in (11, 12)
    assert generator._rail_shortcut_ok(start, bend, *terrain)
    assert generator._rail_shortcut_ok(bend, end, *terrain)


def test_rail_straightening_does_not_cross_water() -> None:
    width, height = 9, 7
    elevation = [0.5] * (width * height)
    crossing = bytearray(width * height)
    tunnels = bytearray(width * height)
    # A curved rail detours south around a flooded cell at (3, 3) = 30.
    bent = [27, 28, 29, 38, 47, 48, 49, 40, 31, 32, 33]
    crossing[30] = 1
    straightened = generator._straighten_rail(bent, elevation, crossing, tunnels, width, height)
    assert straightened[0] == bent[0]
    assert straightened[-1] == bent[-1]
    assert 30 not in straightened
    assert all(not crossing[cell] for cell in straightened)
    assert len(straightened) > 2


def test_inland_lakes_shrink_and_tiny_ponds_drop_while_sea_stays() -> None:
    width, height = 7, 7
    n = width * height
    elevation = [0.6] * n
    filled = [0.6] * n
    # Inland basin: 4x4 low area filled to a flat spill level, separated from
    # the coastal sea by the dry high column at ix=1.
    for iy in range(2, 6):
        for ix in range(2, 6):
            idx = iy * width + ix
            elevation[idx] = 0.3 + (ix + iy) * 0.01
            filled[idx] = 0.55
    # Border-connected sea on the left edge.
    for iy in range(1, 6):
        idx = iy * width
        elevation[idx] = 0.15
        filled[idx] = 0.25
    water = generator._limit_inland_lakes(elevation, filled, width, height, max_cells=4, min_cells=2)
    wet = [i for i, level in enumerate(water) if level > 0.0]
    sea = [iy * width for iy in range(1, 6)]
    inland = [idx for idx in wet if idx not in sea]
    assert all(water[idx] == 0.25 for idx in sea)
    assert len(inland) <= 4
    # Lowest basin cells (near ix=1, iy=1) survive when the lake shrinks.
    assert (2 * width + 2) in inland


def test_trace_route_spans_finds_crossings_on_simplified_segments() -> None:
    width, height = 5, 1
    mask = bytearray([0, 0, 1, 1, 0])
    spans = generator._trace_route_spans([(10.0, 50.0), (90.0, 50.0)], mask, width, height)
    assert len(spans) == 1
    assert spans[0][0][0] <= 50.0
    assert spans[0][-1][0] >= 70.0


def test_merge_close_spans_joins_nearby_tunnel_sections() -> None:
    spans = (
        ((1.0, 1.0), (2.0, 1.0)),
        ((3.0, 1.0), (4.0, 1.0)),
        ((9.0, 1.0), (10.0, 1.0)),
    )
    merged = generator._merge_close_spans(spans, max_gap=1.5)
    assert len(merged) == 2
    assert merged[0] == ((1.0, 1.0), (2.0, 1.0), (3.0, 1.0), (4.0, 1.0))
    assert merged[1] == ((9.0, 1.0), (10.0, 1.0))


# Keep the original coastline regression and apply the multi-seed validation
# limit to the current recipe. The full 384² fixture has its own tighter bound.
@pytest.mark.parametrize(("sea_level", "max_distance"), [(0.25, 75.0), (None, 85.0)])
def test_population_fills_regional_quotas_and_validates_placement(sea_level: float | None, max_distance: float) -> None:
    blueprint = _small_blueprint(width=96, height=96)
    if sea_level is not None:
        blueprint = replace(blueprint, sea_level=sea_level)
    world = generator.generate_terrain(blueprint)
    population = world.stats["population"]

    assert population["total"] == 48
    assert population["by_role"] == {
        "vault": 6,
        "major-town": 3,
        "minor-settlement": 9,
        "industry": 5,
        "signal": 4,
        "ruin": 13,
        "cache": 8,
    }
    assert population["by_region"] == {
        "juniper": 7,
        "rust": 9,
        "saltmarsh": 5,
        "ashen": 7,
        "divide": 10,
        "stackyards": 10,
    }
    assert population["quotas_met"] is True
    assert population["deficits"] == []
    assert population["spacing_violations"] == 0
    assert population["invalid_placements"] == 0
    assert population["inhabited_total"] == 25
    assert population["inhabited_connected"] == 25
    assert population["generated_places"] == 37
    assert population["relaxed_placements"] == 0
    assert population["early_discoveries"] >= 3
    assert population["rival_count"] == 2
    assert population["nearest_rival_distance"] > 15.0
    assert population["major_towns_without_home"] is True
    assert population["tidewater_to_bazaar"] <= max_distance
    assert world.placement_checksum
    network = world.stats["network"]
    assert 30 <= network["logical_links"] <= 42
    assert network["corridor_links"] == 9
    assert network["required_corridors_connected"] is True
    assert network["corridor_distances"]["H-3"] <= 90.0
    assert 6 <= network["road_classes"]["highway"] <= 8
    assert 12 <= network["road_classes"]["regional"] <= 20
    assert 12 <= network["road_classes"]["local"] <= 20
    assert network["road_classes"]["trail"] == 2
    assert network["backbone_links"] >= 2
    assert 2 <= network["loop_links"] <= 4
    assert network["trail_links"] == 2
    assert network["secondary_connector_count"] >= 1
    assert 430.0 <= network["unique_road_length"] <= 650.0
    assert network["short_junction_edge_count"] <= 5
    assert network["maximum_settlement_detour"] <= 4.0
    assert network["segments"] >= network["logical_links"]
    assert network["junctions"] > 0
    assert len(world.roads) == network["segments"]
    assert sum(1 for route in world.roads if route.kind == "trail") >= network["trail_links"]
    assert all(route.road_class in generator.ROAD_CLASSES for route in world.roads)
    assert all(route.tunnels == () for route in world.roads if route.kind == "trail")
    assert any(route.road_class == "highway" and "H-1" in route.corridors for route in world.roads)
    assert any(route.road_class == "highway" and "H-3" in route.corridors for route in world.roads)
    assert any(route.road_class == "regional" and "R-5" in route.corridors for route in world.roads)

    generated = [place for place in world.places if place.blueprint.id not in {p.id for p in blueprint.places}]
    assert len(generated) == 37
    assert all(place.blueprint.role for place in generated)
    vault_statuses = {place.blueprint.status for place in generated if place.blueprint.role == "vault"}
    assert "Vault · abandoned" in vault_statuses
    assert "Vault · sealed" in vault_statuses
    assert "Raid inbound · 24 min" in vault_statuses


def test_road_network_splits_shared_corridors_into_graph_segments() -> None:
    blueprint = _small_blueprint(width=96, height=96)
    world = generator.generate_terrain(blueprint)
    network = world.stats["network"]
    place_ids = {place.blueprint.id for place in world.places}
    junction_ids = {junction_id for junction_id, _ in world.junctions}
    node_ids = place_ids | junction_ids

    assert network["authored_links"] == len(blueprint.road_links)
    assert 30 <= network["logical_links"] <= 42
    assert network["corridor_links"] == 9
    assert network["required_corridors_connected"] is True
    assert network["short_junction_edge_count"] <= 5
    assert network["segments"] > network["logical_links"]
    assert network["trail_links"] == 2
    assert network["junctions"] > 0
    assert all(route.from_id in node_ids for route in world.roads)
    assert all(route.to_id in node_ids for route in world.roads)
    assert all(route.from_id in place_ids for route in world.rails)
    assert {place.blueprint.id for place in world.places} >= set(network["major_towns"])
    for route in world.roads:
        if "H-1" in route.corridors or "H-3" in route.corridors:
            assert route.road_class == "highway"
        if "R-5" in route.corridors and not ("H-1" in route.corridors or "H-3" in route.corridors):
            assert route.road_class == "regional"
    assert generator._best_road_class("local", "highway") == "highway"


def test_multi_seed_validation_keeps_world_invariants() -> None:
    for seed in (
        "wasteland-blueprint-v1",
        "wasteland-blueprint-v2",
        "wasteland-blueprint-v3",
    ):
        world = generator.generate_terrain(_small_blueprint(width=96, height=96, seed=seed))
        population = world.stats["population"]
        network = world.stats["network"]
        assert population["quotas_met"], (seed, population["deficits"])
        assert population["total"] == 48
        assert population["spacing_violations"] == 0
        assert population["invalid_placements"] == 0
        assert population["inhabited_connected"] == population["inhabited_total"]
        assert population["early_discoveries"] >= 3
        assert population["rival_count"] >= 2
        assert population["nearest_rival_distance"] > 15.0
        assert population["major_towns_without_home"] is True
        assert population["tidewater_to_bazaar"] <= 85.0
        assert 30 <= network["logical_links"] <= 42
        assert network["corridor_links"] == 9
        assert network["required_corridors_connected"] is True
        assert network["corridor_distances"]["H-3"] <= 90.0
        assert 6 <= network["road_classes"]["highway"] <= 8
        assert 12 <= network["road_classes"]["regional"] <= 20
        assert 12 <= network["road_classes"]["local"] <= 20
        assert network["backbone_links"] >= 2
        assert 2 <= network["loop_links"] <= 4
        assert network["trail_links"] == 2
        assert network["secondary_connector_count"] >= 1
        assert network["short_junction_edge_count"] <= 5
        assert network["unique_road_length"] >= 430.0
        assert network["maximum_settlement_detour"] <= 4.0
        assert network["junctions"] > 0
        assert all(route.tunnels == () for route in world.roads if route.kind == "trail")


def test_every_river_reaches_water_another_river_or_the_map_edge() -> None:
    world = generator.generate_terrain(_small_blueprint(width=96, height=96))
    lines = [river.points for river in world.rivers]
    for line in lines:
        x, y = line[-1]
        cell = int(y * 0.96) * 96 + int(x * 0.96)
        joins = any(line is not other and (x, y) in other for other in lines)
        assert joins or world.water_level[cell] > 0 or min(x, y, 100 - x, 100 - y) < 1


def test_required_corridor_failure_reports_id_and_leg() -> None:
    blueprint = _small_blueprint(width=48, height=48)
    broken = replace(
        blueprint,
        road_corridors=(
            generator.RoadCorridor(
                "BAD",
                "regional",
                ("clinic", "does-not-exist"),
                required=True,
            ),
        ),
    )
    with pytest.raises(ValueError, match="Required corridor BAD could not route clinic -> does-not-exist"):
        generator.generate_terrain(broken)


def test_paved_shortcut_respects_riverbank_clearance() -> None:
    bend = ((1.5, 3.5), (5.5, 5.0), (9.5, 3.5))
    road = generator.RouteLine("main", "road", "west", "east", bend, generator._path_length(bend), road_class="highway")
    dry = bytearray(10000)
    bank = dry.copy()
    bank[3 * 100 + 5] = 1

    straight, _ = generator._cleanup_junction_clusters([road], [], dry, dry, 100, 100, dry)
    protected, _ = generator._cleanup_junction_clusters([road], [], dry, dry, 100, 100, bank)

    assert straight[0].points == (bend[0], bend[-1])
    assert protected[0].points == bend


def test_short_steep_finish_after_flat_approach_gets_a_switchback() -> None:
    width = height = 200
    elevation = [0.3 + max(0, i % width / 2 - 21) * 0.04 for i in range(width * height)]
    dry = bytearray(width * height)
    road = [(5.0, 50.0), (25.0, 50.0)]
    path = generator._add_road_switchbacks(road, elevation, dry, width, height, [])
    assert path[0] == road[0]
    assert path[-1] == road[-1]
    assert min(y for _, y in path) < 49
    assert max(y for _, y in path) > 51
    assert all(y == 50 for x, y in path if x < 20)
    assert generator._add_road_switchbacks(road, elevation, dry, width, height, [road[-1]]) == road


def test_a_seed_keeps_giving_the_same_land() -> None:
    world = generator.generate_terrain(replace(generator.load_blueprint(), width=96, height=96))
    heights = bytes(round(value * 255) for value in world.elevation)
    assert hashlib.sha256(heights).hexdigest()[:16] == "160b3a715a761886"


def test_noise_blur_and_erosion_match_the_original_python_bit_for_bit() -> None:
    # The hash comes from the Python version these replaced. No step here calls the platform's math library.
    noise = generator.ValueNoise("exact")
    land = [noise.fbm(i % 48 * 0.07, i // 48 * 0.07, 4) for i in range(48 * 40)]
    generator._box_blur(land, 48, 40, radius=2, passes=1)
    generator._hydraulic_erosion(land, replace(generator.load_blueprint(), width=48, height=40, seed="exact"))
    assert hashlib.sha256(struct.pack(f"<{len(land)}d", *land)).hexdigest()[:16] == "2727dcd49b20c20d"


@pytest.mark.parametrize(("size", "setting"), [((1, 64), {}), ((9, 9), {}), ((8, 8), {"inertia": math.nan})])
def test_erosion_refuses_land_and_settings_it_cannot_use(size: tuple[int, int], setting: dict[str, float]) -> None:
    blueprint = generator.load_blueprint()
    broken = replace(blueprint, width=size[0], height=size[1], erosion=replace(blueprint.erosion, **setting))
    with pytest.raises(ValueError, match="grid|finite"):
        generator._hydraulic_erosion([0.5] * 64, broken)
