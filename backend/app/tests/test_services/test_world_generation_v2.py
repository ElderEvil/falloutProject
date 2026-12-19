"""Generator v2: elevation, mountains, lakes and rivers, with every vault slot and catalog place kept on open land."""

import itertools
import math

import pytest

from app.services.map import heightmap
from app.services.map.world_generation import (
    PublicAnchor,
    WorldConfig,
    WorldRecipe,
    _largest_traversable_component,
    canonical_payload,
    generate_world,
    snapshot_checksum,
)
from app.utils.place_seed import load_seed_entries
from app.utils.places import collision_nudge, normalize_place_name, schematic_coords
from app.utils.vault_slots import all_slot_coords

LIVE_SEED = "wasteland-atlas-v1"


def _catalog_places() -> list[tuple[str, float, float]]:
    """The seed roster where a fresh registry seeds it: a realistic stand-in for live registry rows."""
    places, occupied = [], set()
    for entry in load_seed_entries():
        name = normalize_place_name(entry["name"])
        if entry["kind"] == "vault":
            x, y = float(entry["coord_x"]), float(entry["coord_y"])
        else:
            x, y = collision_nudge(schematic_coords(name), occupied)
        occupied.add((round(x, 1), round(y, 1)))
        places.append((name, x, y))
    return places


def _v2(seed: str = LIVE_SEED, anchors: tuple[PublicAnchor, ...] | None = None) -> WorldRecipe:
    return WorldRecipe(
        seed=seed,
        config=WorldConfig(),
        anchors=heightmap.v2_anchors(_catalog_places()) if anchors is None else anchors,
        generator_version=2,
    )


@pytest.fixture(scope="module")
def world():
    return generate_world(_v2())


def test_v1_worlds_are_untouched_by_v2():
    """The live v1 world keeps its checksum and its payload never grows the v2 fields."""
    v1 = generate_world(WorldRecipe(seed=LIVE_SEED, config=WorldConfig()))

    assert snapshot_checksum(v1) == "bb7fc58a79da88423878a35a06520e19"
    assert (v1.elevation, v1.rivers) == ([], [])
    assert "elevation" not in canonical_payload(v1)
    assert "mountains" not in v1.terrain


def test_v2_is_deterministic_and_carries_elevation_and_rivers(world):
    again = generate_world(_v2())

    assert snapshot_checksum(again) == snapshot_checksum(world)
    assert len(world.elevation) == len(world.terrain) == 80 * 80
    assert all(0 <= e <= 255 for e in world.elevation)
    assert world.rivers
    assert {"mountains", "hills", "water", "forest"} <= set(world.terrain)


def test_anchors_are_every_slot_then_every_given_place():
    anchors = heightmap.v2_anchors([("hub:a", 10.0, 20.0)])

    assert [(a.coord_x, a.coord_y) for a in anchors[:-1]] == list(all_slot_coords())
    assert anchors[-1] == PublicAnchor("place:hub:a", 10.0, 20.0)


def test_every_anchor_stands_on_reachable_open_land(world):
    recipe = _v2()
    reachable = _largest_traversable_component(world.terrain, world.width, world.height)

    for anchor, cell in zip(recipe.anchors, heightmap.anchor_cells(recipe), strict=True):
        assert world.terrain[cell] not in ("water", "mountains"), anchor.id
        assert cell in reachable, anchor.id


def test_rivers_run_downhill_from_open_land_into_water_the_edge_or_another_river(world):
    width = world.width
    water = {i for i, t in enumerate(world.terrain) if t == "water"}
    anchors = set(heightmap.anchor_cells(_v2()))
    cells = [[int(y * width / 100) * width + int(x * width / 100) for x, y in line] for line in world.rivers]
    drawn: set[int] = set()

    for line in cells:
        assert line[0] not in anchors, "a river springs from a vault or a place"
        end = line[-1]
        x, y = end % width, end // width
        assert end in water or end in drawn or x in (0, width - 1) or y in (0, width - 1)
        drawn.update(line)
        # Downhill on the filled surface: the raw bytes may rise by a rounding step where a depression was filled.
        assert world.elevation[line[-1]] <= world.elevation[line[0]]


def test_a_vault_walled_in_by_mountains_gets_a_pass_out():
    """Ranges are noise; one that closes around an anchor is cut, not left as an unreachable pocket."""
    width = 9
    recipe = WorldRecipe(
        seed="pocket",
        config=WorldConfig(width=width, height=width),
        anchors=(PublicAnchor("slot:0", 50.0, 50.0),),
        generator_version=2,
    )
    terrain = ["wasteland"] * (width * width)
    for i in range(width * width):
        x, y = i % width, i // width
        if max(abs(x - 4), abs(y - 4)) == 2:
            terrain[i] = "mountains"
    elevation = [0.5] * (width * width)
    assert 4 * width + 4 not in _largest_traversable_component(terrain, width, width)

    heightmap._open_passes(recipe, terrain, elevation, pass_height=0.6)

    assert 4 * width + 4 in _largest_traversable_component(terrain, width, width)
    assert terrain.count("mountains") == 15, "one cell of the ring became a pass, the rest stays a range"
    with pytest.raises(RuntimeError, match="anchors off the main reachable land"):
        heightmap.validate_v2(recipe, ["mountains" if t == "hills" else t for t in terrain])


def test_anchor_clearing_clamps_the_core_and_fades_out():
    recipe = WorldRecipe(seed="clear", anchors=(PublicAnchor("slot:0", 50.0, 50.0),), generator_version=2)
    flat_peak = [1.0] * (80 * 80)

    cleared = heightmap.keep_anchors_clear(recipe, flat_peak, lo=0.2, hi=0.6)

    core = 40 * 80 + 40
    assert cleared[core] == pytest.approx(0.6)
    assert 0.6 < cleared[41 * 80 + 41] < 1.0, "the edge of the radius only eases toward the band"
    assert cleared[40 * 80 + 40 + math.ceil(heightmap.ANCHOR_RADIUS) + 1] == 1.0


def test_rivers_on_a_non_square_grid_stay_inside_the_map():
    """Registry y scales by the grid's height, not its width (coords are 0-100 on both axes)."""
    width, height = 10, 80
    elevation = [1 - y / height for y in range(height) for _ in range(width)]

    lines = heightmap.rivers(elevation, set(), width, height, set())

    assert lines
    assert all(0 <= x <= 100 and 0 <= y <= 100 for line in lines for x, y in line)


def test_river_widths_grow_downstream_and_swell_where_a_tributary_joins():
    main = [(1.0, 1.0), (2.0, 1.0), (3.0, 1.0), (4.0, 1.0)]
    tributary = [(2.0, 5.0), (2.0, 4.0), (2.0, 3.0), (2.0, 2.0), (3.0, 1.0)]
    widths = heightmap.river_widths([main, tributary])

    assert [len(w) for w in widths] == [4, 5]
    assert widths[0] == sorted(widths[0])
    joined = widths[0][2] - widths[0][1]
    assert joined > (widths[0][1] - widths[0][0]) * 3
    assert widths[0][2] > widths[1][-1]


def _courses(world):
    return heightmap.river_courses(world.rivers, world.terrain, world.elevation, world.width, world.height)


def _distance_to_line(point, line):
    px, py = point
    best = math.inf
    for (ax, ay), (bx, by) in itertools.pairwise(line):
        dx, dy = bx - ax, by - ay
        t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / ((dx * dx + dy * dy) or 1)))
        best = min(best, math.hypot(px - ax - t * dx, py - ay - t * dy))
    return best


def test_river_courses_are_smoothed_widthed_and_deterministic(world):
    courses = _courses(world)
    assert courses == _courses(world)
    assert len(courses) == len(world.rivers)
    for (points, widths), line in zip(courses, world.rivers, strict=True):
        assert len(points) == len(widths) > len(line)
        assert points[0] == pytest.approx(line[0])
        assert all(heightmap.RIVER_MIN_WIDTH <= w <= heightmap.RIVER_MOUTH_WIDTH for w in widths)


def test_a_tributary_course_ends_on_the_course_it_joins(world):
    courses = _courses(world)
    joins = 0
    for i, line in enumerate(world.rivers):
        end = tuple(line[-1])
        receiver = next((j for j in range(i) if end in {tuple(p) for p in world.rivers[j]}), None)
        if receiver is not None:
            joins += 1
            assert _distance_to_line(courses[i][0][-1], courses[receiver][0]) < 1e-3
    assert joins


def test_a_long_flat_river_meanders_a_little_but_keeps_its_ends():
    line = [(10.0 + i, 50.0) for i in range(30)]
    flat = ["wasteland"] * (80 * 80)
    [(points, _)] = heightmap.river_courses([line], flat, [100] * (80 * 80), 80, 80)
    drift = max(abs(y - 50.0) for _, y in points)
    assert 0.1 < drift <= 0.4
    assert points[0] == pytest.approx(line[0])


def test_a_river_reaching_the_map_edge_runs_out_to_the_boundary():
    line = [(50.0, 90.0 + i * 1.25) for i in range(8)]
    flat = ["wasteland"] * (80 * 80)
    [(points, _)] = heightmap.river_courses([line], flat, [100] * (80 * 80), 80, 80)
    assert points[-1][1] == pytest.approx(100.0)


def test_two_tributaries_meeting_a_river_at_one_point_are_each_counted_once():
    main = [(1.0, 1.0), (2.0, 1.0), (3.0, 1.0)]
    left = [(2.0, 4.0), (2.0, 3.0), (2.0, 2.0), (2.0, 1.0)]
    right = [(2.5, 4.0), (2.5, 3.0), (2.5, 2.0), (2.0, 1.0)]
    alone = heightmap.river_widths([main, left])
    both = heightmap.river_widths([main, left, right])

    assert both[1] == alone[1]
    assert both[0][1] > alone[0][1]


def test_river_courses_without_elevation_treat_the_land_as_flat():
    line = [(10.0 + i, 50.0) for i in range(30)]
    flat = ["wasteland"] * (80 * 80)
    without = heightmap.river_courses([line], flat, [], 80, 80)
    assert without == heightmap.river_courses([line], flat, [100] * (80 * 80), 80, 80)
