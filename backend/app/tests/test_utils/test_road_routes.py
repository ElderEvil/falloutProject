import itertools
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


def _crossroads(checksum: str, kinds: tuple[str, str] = ("highway", "country")) -> dict:
    """Two roads crossing at (50, 50), plus a lone road and a railway that share no vertex with them."""
    return {
        "checksum": checksum,
        "segments": [
            {"id": "a", "kind": kinds[0], "points": [[10, 50], [50, 50], [90, 50]]},
            {"id": "b", "kind": kinds[1], "points": [[50, 10], [50, 50], [50, 90]]},
            {"id": "lone", "kind": "country", "points": [[10, 20], [90, 20]]},
            {"id": "rail", "kind": "railroad", "points": [[10, 80], [50, 80], [90, 80]]},
        ],
    }


@pytest.mark.parametrize(
    ("kinds", "tier"), [(("country", "country"), 1), (("highway", "country"), 2), (("highway", "highway"), 3)]
)
def test_a_tollbooth_stands_where_roads_meet_and_its_tier_follows_the_roads(kinds, tier) -> None:
    (booth,) = road_routes.booths(_crossroads(f"cross-{tier}", kinds), slots=[])

    assert booth.point == (50, 50)
    assert booth.tier == tier
    assert booth.id == "booth-50.00-50.00"


def test_tollbooths_keep_clear_of_vault_slots_and_of_each_other() -> None:
    near_slot = road_routes.booths(_crossroads("near-slot"), slots=[(50, 50 + road_routes.BOOTH_CLEARANCE - 0.1)])
    spaced = road_routes.booths(
        {
            "checksum": "spaced",
            "segments": [
                {"id": "a", "kind": "country", "points": [[10, 50], [50, 50], [55, 50], [90, 50]]},
                {"id": "b", "kind": "country", "points": [[50, 10], [50, 50]]},
                {"id": "c", "kind": "country", "points": [[55, 10], [55, 50]]},
            ],
        },
        slots=[],
    )

    assert near_slot == ()
    assert [booth.point for booth in spaced] == [(50, 50)]


@pytest.mark.usefixtures("default_world_snapshot")
async def test_the_default_world_has_spaced_tollbooths_clear_of_every_slot(async_session) -> None:
    from app.services.world_snapshot_service import world_snapshot_service
    from app.utils.vault_slots import all_slot_coords

    snapshot = await world_snapshot_service.get_or_generate(async_session)
    found = road_routes.booths(snapshot.roads, list(all_slot_coords()))

    assert 10 <= len(found) <= 40
    assert all(min(math.dist(b.point, s) for s in all_slot_coords()) >= road_routes.BOOTH_CLEARANCE for b in found)
    assert all(math.dist(a.point, b.point) >= road_routes.BOOTH_GAP for a, b in itertools.combinations(found, 2))
    assert len({b.id for b in found}) == len(found)


def test_only_booths_on_explored_tiles_are_visible() -> None:
    found = road_routes.booths(_crossroads("fog"), slots=[])
    middle_only = bytearray(TILES * TILES)
    middle_only[5 * TILES + 5] = 1

    assert road_routes.visible(found, NONE_FOUND, TILES) == []
    assert road_routes.visible(found, middle_only, TILES) == list(found)


def test_a_route_meets_the_booths_on_its_road_vertices_once_each_in_walking_order() -> None:
    roads = {
        "checksum": "line",
        "segments": [
            {"id": "a", "kind": "country", "points": [[10, 50], [30, 50], [70, 50]]},
            {"id": "b", "kind": "country", "points": [[30, 10], [30, 50]]},
            {"id": "c", "kind": "country", "points": [[70, 10], [70, 50], [90, 50]]},
        ],
    }
    found = list(road_routes.booths(roads, slots=[]))
    route = road_routes.timed([(10, 52), (10, 50), (30, 50), (70, 50), (70, 50), (90, 50)], hours_per_unit=0.1)

    assert [b.point for b in road_routes.on_route(found, route)] == [(30, 50), (70, 50)]
    assert road_routes.on_route(found, None) == []


def test_a_detour_cannot_rejoin_the_road_the_gang_holds_near_its_booth() -> None:
    # A road with a vertex every 2 units; the booth stands mid-road. Walking on past it is the gang's stretch.
    roads = _roads("held", *[(x, 52) for x in range(10, 92, 2)])
    booth = (50, 52)

    path, cost = road_routes.plan(_world(), roads, ALL_FOUND, TILES, booth, (90, 50), held=booth)

    rejoin = path[1]
    assert math.dist(rejoin, booth) > road_routes.LINK
    assert all(math.dist(p, booth) > road_routes.LINK for p in path[1:-1])
    # Going around costs more than the road straight past the booth would have.
    free, free_cost = road_routes.plan(_world(), roads, ALL_FOUND, TILES, booth, (90, 50))
    assert free[1] != rejoin
    assert cost > free_cost
