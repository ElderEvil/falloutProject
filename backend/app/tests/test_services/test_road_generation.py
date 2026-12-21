import math
from collections import Counter
from itertools import pairwise, starmap
from random import Random
from uuid import uuid4

import pytest

from app.services.map import road_generation
from app.services.map.road_generation import (
    RoadPlan,
    _geometry,
    generate_roads,
    place_access_road,
    place_on_road,
    road_segment_clear,
)
from app.services.map.world_generation import WorldRecipe, generate_world, snapshot_checksum

SEED = "wasteland-atlas-v1"
_BACKBONE = {(50.5, 50.5), (50.5, 60.5)}


def _roads_for_world(seed):
    world = generate_world(WorldRecipe(seed=seed))
    original = snapshot_checksum(world)
    roads = generate_roads(
        terrain=list(world.terrain), width=world.width, height=world.height, seed=seed, base_checksum=original
    )
    return world, original, roads


def _roads(terrain, width, height, seed):
    return generate_roads(terrain=terrain, width=width, height=height, seed=seed, base_checksum="base")


def _spur(origin, *, terrain=None, land=None, vertices=_BACKBONE):
    return place_access_road(
        terrain=terrain or ["wasteland"] * 10000,
        width=100,
        height=100,
        origin=origin,
        land=land or set(range(10000)),
        vertices=vertices,
        location_id=str(uuid4()),
    )


def _junction_connected(segments):
    # Smoothing must preserve exact junction vertices across the whole network.
    joined, points = {0}, set(segments[0].points)
    while True:
        previous = len(joined)
        for i, road in enumerate(segments):
            if points.intersection(road.points):
                joined.add(i)
                points.update(road.points)
        if len(joined) == previous:
            return len(joined) == len(segments)


@pytest.mark.parametrize("seed", [SEED, "road-test-a", "road-test-b"])
def test_roads_reproduce_without_changing_geography_and_stay_on_land(seed):
    world, original, roads = _roads_for_world(seed)
    assert roads.model_dump_json() == _roads_for_world(seed)[2].model_dump_json()
    assert snapshot_checksum(world) == original
    assert roads.base_checksum == original
    assert {r.kind for r in roads.segments} == {"highway", "country", "railroad"}
    assert len(roads.segments) <= 85
    assert len({r.id for r in roads.segments}) == len(roads.segments)
    for road in roads.segments:
        for a, b in pairwise(road.points):
            assert road_segment_clear(list(world.terrain), world.width, world.height, a, b)
    for rail in (False, True):
        assert _junction_connected([r for r in roads.segments if (r.kind == "railroad") == rail])
    counts = Counter(p for road in roads.segments for p in road.points)
    for road in roads.segments:
        if road.kind == "country":
            assert counts[road.points[-1]] > 1
    assert any(abs(x / 1.25 - 0.5 - round(x / 1.25 - 0.5)) > 0.01 for r in roads.segments for x, _ in r.points)


def test_water_never_gets_roads_and_casing_cannot_clip_it():
    terrain = ["wasteland"] * 100
    terrain[55] = "water"
    assert not road_segment_clear(terrain, 10, 10, (49.8, 40), (49.8, 70))
    assert road_segment_clear(terrain, 10, 10, (49, 40), (49, 70))
    assert not road_segment_clear(terrain, 10, 10, (40, 40), (70, 70))

    width = height = 40
    island = ["ruins" if x < 25 or x > 30 else "water" for _y in range(height) for x in range(width)]
    roads = _roads(island, width, height, "barrier")
    assert roads.segments
    for road in roads.segments:
        assert all(x < 62.5 for x, _y in road.points)
        assert all(road_segment_clear(island, width, height, a, b) for a, b in pairwise(road.points))

    empty = _roads(["water"] * 4, 2, 2, "sea")
    assert empty.segments == []
    assert empty.checksum


@pytest.mark.parametrize(
    ("terrain", "width", "height"), [(["wasteland"], 0, 1), (["water"], 2, 2), (["unknown"], 1, 1)]
)
def test_invalid_grid_fails_clearly(terrain, width, height):
    with pytest.raises(ValueError, match="terrain grid"):
        _roads(terrain, width, height, "bad")


def test_default_network_is_dense_curved_and_reaches_outer_regions():
    _, _, roads = _roads_for_world(SEED)
    assert len(roads.segments) >= 30
    local = [r for r in roads.segments if r.kind == "country"]
    assert len(local) >= 22
    # Judge curvature on routes, excluding short access spurs added for coverage.
    local = [r for r in local if math.dist(r.points[0], r.points[-1]) >= 6]
    assert len(local) >= 22
    curved = 0
    for road in local:
        chord = math.dist(road.points[0], road.points[-1])
        length = sum(starmap(math.dist, pairwise(road.points)))
        curved += length > chord * 1.04
    assert curved >= len(local) * 0.65

    assert len([r for r in roads.segments if r.kind == "country"]) >= 60
    points = [point for road in roads.segments if road.kind == "country" for point in road.points]
    assert min(x for x, _ in points) < 7
    assert max(x for x, _ in points) > 93
    assert min(y for _, y in points) < 7
    assert max(y for _, y in points) > 93


def test_railroad_keeps_open_corridors_straight():
    points = [(float(x), 50.0) for x in range(10, 91)]
    result = _geometry(points, {(50.0, 50.0)}, lambda a, b: True, Random(1), "railroad")
    assert all(y == 50 for _, y in result)
    assert len(result) <= 4
    assert (50.0, 50.0) in result


def _ridge_world():
    """40x40 open land split by a high ridge (x 45-55) with one low pass near the top (y 10-20).

    Returns the ridge's crest (x 47.5-52.5, clear of the pass): curves may graze the ridge's flanks at the pass.
    """
    size = 40
    ridge = {y * size + x for y in range(size) for x in range(18, 22) if not 4 <= y < 8}
    crest = {y * size + x for y in range(10, size) for x in range(19, 21)}
    return size, [250 if cell in ridge else 20 for cell in range(size * size)], crest


def test_straightened_roads_keep_to_the_pass_instead_of_crossing_a_ridge():
    size, elevation, crest = _ridge_world()
    roads = generate_roads(
        terrain=["wasteland"] * size * size,
        width=size,
        height=size,
        seed=SEED,
        base_checksum="base",
        plan=RoadPlan(elevation=elevation, hubs=[(20.0, 60.0), (80.0, 60.0)], stops=[]),
    )

    trunk = [r for r in roads.segments if r.kind in ("highway", "railroad")]
    assert {r.kind for r in trunk} == {"highway", "railroad"}
    for road in trunk:
        for a, b in pairwise(road.points):
            for i in range(21):
                x, y = a[0] + (b[0] - a[0]) * i / 20, a[1] + (b[1] - a[1]) * i / 20
                assert int(y * size / 100) * size + int(x * size / 100) not in crest, (road.kind, (x, y))


def test_neighbouring_places_link_into_loops(monkeypatch):
    size = 60
    plan = RoadPlan(
        elevation=[20] * size * size,
        hubs=[(15.0, 15.0), (85.0, 15.0)],
        stops=[(30.0, 70.0), (42.0, 78.0), (55.0, 70.0), (68.0, 78.0)],
    )

    def country(base):  # a distinct base per call: the suite memoises generation by its arguments
        roads = generate_roads(
            terrain=["wasteland"] * size * size, width=size, height=size, seed=SEED, base_checksum=base, plan=plan
        )
        return [r.points for r in roads.segments if r.kind == "country"]

    linked = country("linked")
    monkeypatch.setattr(road_generation, "STOP_LINKS", 0)
    spurs = country("spurs-only")

    assert len(linked) > len(spurs), "neighbouring places gained no road between them"

    def closed(road, roads):  # both ends meet another road: a loop rather than a dangling spur
        others = {point for other in roads if other is not road for point in other}
        return road[0] in others and road[-1] in others

    # Junctions shift with the extra links, so compare loop counts within each network, not road shapes.
    assert sum(closed(road, linked) for road in linked) > sum(closed(road, spurs) for road in spurs)


def test_a_planned_world_runs_roads_off_every_edge():
    size = 60
    plan = RoadPlan(elevation=[20] * size * size, hubs=[(35.0, 40.0), (65.0, 60.0)], stops=[(50.0, 30.0)])
    roads = generate_roads(
        terrain=["wasteland"] * size * size, width=size, height=size, seed=SEED, base_checksum="edges", plan=plan
    )
    rim = 100 / size  # the outermost cell row, in registry units

    def side(point):
        x, y = point
        return {"west": x < rim, "east": x > 100 - rim, "north": y < rim, "south": y > 100 - rim}

    def sides(kind):
        return {
            name
            for road in roads.segments
            if road.kind == kind
            for end in (road.points[0], road.points[-1])
            for name, on in side(end).items()
            if on
        }

    assert sides("highway") == {"west", "east", "north", "south"}
    assert sides("country"), "no track leaves the map"


def test_a_highway_bores_through_a_thin_range_instead_of_going_around():
    size = 40
    # A one-cell mountain wall down the middle, open only near the top and bottom edges.
    terrain = ["mountains" if x == 20 and 3 <= y <= 36 else "wasteland" for y in range(size) for x in range(size)]
    plan = RoadPlan(elevation=[20] * size * size, hubs=[(30.0, 50.0), (70.0, 50.0)], stops=[])
    roads = generate_roads(terrain=terrain, width=size, height=size, seed=SEED, base_checksum="bore", plan=plan)

    tunnels = [road for road in roads.segments if road.tunnel]
    assert len(tunnels) == 1
    (ax, ay), (bx, by) = tunnels[0].points
    assert tunnels[0].kind == "highway"
    assert ax < 50 < bx  # straight across the wall, not around it
    assert abs(ay - 50) < 3
    assert abs(by - 50) < 3
    # Open road meets the bore at both portals, so the network (and travel over it) runs through.
    open_points = {point for road in roads.segments if not road.tunnel for point in road.points}
    assert {(ax, ay), (bx, by)} <= open_points


def test_a_bore_never_crosses_water_missed_by_the_hub_line():
    size = 80
    terrain = ["wasteland"] * (size * size)
    for y in range(3, 77):
        for x in range(39, 44):
            terrain[y * size + x] = "mountains"
    terrain[30 * size + 41] = "water"
    plan = RoadPlan(elevation=[20] * (size * size), hubs=[(25.625, 38.125), (75.625, 39.375)], stops=[])
    roads = generate_roads(terrain=terrain, width=size, height=size, seed=SEED, base_checksum="bore-water", plan=plan)

    assert [road for road in roads.segments if road.tunnel] == []
    for road in roads.segments:
        assert all(road_segment_clear(terrain, size, size, a, b) for a, b in pairwise(road.points))


def test_a_bore_pair_is_only_emitted_once():
    size = 40
    terrain = ["mountains" if x == 20 and 3 <= y <= 36 else "wasteland" for y in range(size) for x in range(size)]
    plan = RoadPlan(elevation=[20] * (size * size), hubs=[(25.0, 50.0), (30.0, 50.0), (70.0, 50.0)], stops=[])
    roads = generate_roads(terrain=terrain, width=size, height=size, seed=SEED, base_checksum="bore-dedup", plan=plan)

    tunnels = [road for road in roads.segments if road.tunnel]
    assert len(tunnels) == 1


def test_open_roads_omit_the_tunnel_field():
    from app.schemas.world_snapshot import WorldRoadRead

    open_road = WorldRoadRead(id="road-1", kind="highway", points=[(1.0, 2.0), (3.0, 4.0)])
    bore = WorldRoadRead(id="road-2", kind="highway", points=[(1.0, 2.0), (3.0, 4.0)], tunnel=True)
    assert "tunnel" not in open_road.model_dump(mode="json")
    assert bore.model_dump(mode="json")["tunnel"] is True


def _access_road_for(origin):
    # One country backbone (0-100 units, all land) that a spur may join.
    return _spur(origin)


@pytest.mark.parametrize(
    ("origin", "on_road", "spur"),
    [
        ((49.5, 50.5), False, True),
        ((48.4, 50.5), False, False),
        ((50.5, 50.5), True, False),
        ((50.8, 50.5), True, False),
    ],
)
def test_access_spurs_skip_network_vertices_and_distant_places(origin, on_road, spur):
    access = _access_road_for(origin)
    assert place_on_road(origin, _BACKBONE) is on_road
    assert (access is not None) is spur


def test_access_road_rejects_short_distance_with_long_water_detour():
    terrain = ["wasteland"] * 10000
    terrain[5050] = "water"
    access = _spur((49.5, 50.5), terrain=terrain, land=set(range(10000)) - {5050}, vertices={(51.5, 50.5)})
    assert access is None
