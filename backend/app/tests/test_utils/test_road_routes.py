import math
from types import SimpleNamespace

import pytest

from app.utils import road_routes

TILES = 10
ALL_FOUND = bytes([1] * TILES * TILES)
NONE_FOUND = bytes(TILES * TILES)


def _world(water_columns: tuple[int, ...] = ()) -> SimpleNamespace:
    terrain = ["water" if x in water_columns else "wasteland" for _ in range(TILES) for x in range(TILES)]
    return SimpleNamespace(config={"width": TILES, "height": TILES}, terrain=terrain)


def _roads(checksum: str, *points: tuple[float, float], kind: str = "highway") -> dict:
    return {"checksum": checksum, "segments": [{"id": "r", "kind": kind, "points": [list(p) for p in points]}]}


def test_a_found_road_beats_walking_straight_at_half_time() -> None:
    roads = _roads("parallel", (5, 52), (50, 52), (95, 52))

    path, cost = road_routes.plan(_world(), roads, ALL_FOUND, TILES, (5, 50), (95, 50))

    assert path == [(5, 50), (5, 52), (50, 52), (95, 52), (95, 50)]
    assert cost == pytest.approx(2 + 90 * road_routes.ROAD_TIME + 2)


def test_roads_the_vault_has_not_found_and_railroads_are_never_walked() -> None:
    hidden = road_routes.plan(_world(), _roads("hidden", (5, 52), (95, 52)), NONE_FOUND, TILES, (5, 50), (95, 50))
    rails = road_routes.plan(
        _world(), _roads("rails", (5, 52), (95, 52), kind="railroad"), ALL_FOUND, TILES, (5, 50), (95, 50)
    )

    assert hidden == rails == ([(5, 50), (95, 50)], 90)


def test_a_road_crosses_water_a_straight_walk_cannot() -> None:
    world = _world(water_columns=(5,))
    roads = _roads("bridge", (30, 52), (70, 52))

    assert road_routes.plan(world, None, ALL_FOUND, TILES, (30, 50), (70, 50)) is None
    assert road_routes.plan(world, roads, NONE_FOUND, TILES, (30, 50), (70, 50)) is None
    path, _ = road_routes.plan(world, roads, ALL_FOUND, TILES, (30, 50), (70, 50))
    assert path == [(30, 50), (30, 52), (70, 52), (70, 50)]


def test_a_road_too_far_to_join_is_ignored() -> None:
    far = road_routes.LINK + 1
    planned = road_routes.plan(
        _world(), _roads("far", (5, 50 + far), (95, 50 + far)), ALL_FOUND, TILES, (5, 50), (95, 50)
    )

    assert planned == ([(5, 50), (95, 50)], 90)


def test_a_timed_leg_walks_its_links_at_pace_and_its_road_at_road_time() -> None:
    route = road_routes.timed([(0, 0), (0, 2), (10, 2), (10, 0)], hours_per_unit=0.1)

    assert [h for _, _, h in route] == pytest.approx([0, 0.2, 0.7, 0.9])
    assert road_routes.position(route, 0.45) == pytest.approx((5, 2))
    assert road_routes.position(route, -1) == (0, 0)
    assert road_routes.position(route, 99) == (10, 0)
    assert road_routes.hours_at(route, (5, 2.3)) == pytest.approx(0.45)


def test_a_leg_splits_into_what_is_ahead_and_the_way_back() -> None:
    route = road_routes.timed([(0, 0), (0, 2), (10, 2), (10, 0)], hours_per_unit=0.1)

    ahead = road_routes.rest(route, 0.45)
    home = road_routes.back(route, 0.45)

    assert ahead[0] == pytest.approx([5, 2, 0])
    assert ahead[-1] == pytest.approx([10, 0, 0.45])
    assert home[0] == pytest.approx([5, 2, 0])
    assert home[-1] == pytest.approx([0, 0, 0.45])
    assert [p[:2] for p in home] == [pytest.approx([5, 2]), [0, 2], [0, 0]]
    assert math.isclose(road_routes.position(home, 0.25)[0], 0)


def _dense_road(checksum: str, start: tuple[float, float], end: tuple[float, float], step: float = 5) -> dict:
    count = round(math.dist(start, end) / step)
    points = [
        (start[0] + (end[0] - start[0]) * i / count, start[1] + (end[1] - start[1]) * i / count)
        for i in range(count + 1)
    ]
    return _roads(checksum, *points)


def test_a_roam_takes_the_farthest_aim_a_found_road_reaches_in_its_walking_time() -> None:
    roads = _dense_road("east", (10, 52), (90, 52))

    path = road_routes.roam(_world(), roads, ALL_FOUND, TILES, (10, 50), 90, reach=20)

    # Twice the reach costs 2 + 20 + 2 and 1.75x costs 21.5; 1.5x (30 units) fits in 2 + 15 + 2.
    assert path[0] == (10, 50)
    assert path[-1] == pytest.approx((40, 50))


def test_a_roam_walks_straight_without_a_found_road_along_its_heading() -> None:
    roads = _dense_road("east", (10, 52), (90, 52))

    assert road_routes.roam(_world(), roads, NONE_FOUND, TILES, (10, 50), 90, reach=20) is None
    assert road_routes.roam(_world(), roads, ALL_FOUND, TILES, (10, 50), 0, reach=20) is None
