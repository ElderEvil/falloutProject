"""The fog mask: one source for what a vault has explored (ported from the map's former fog.ts)."""

from app.utils.world_terrain import explored_mask, wire_to_tile

TILES = 80


def _mask(home=None, known=(), trail_points=(), travel_routes=()):
    return explored_mask(
        tiles=TILES, home=home, known=list(known), trail_points=list(trail_points), travel_routes=list(travel_routes)
    )


def _explored(mask, x: float, y: float) -> bool:
    return mask[wire_to_tile(y, TILES) * TILES + wire_to_tile(x, TILES)] == 1


def test_reveals_around_the_home_vault() -> None:
    mask = _mask(home=(50, 50))
    assert _explored(mask, 50, 50)
    assert mask[0] == 0


def test_reveals_around_known_places_and_trail_points() -> None:
    mask = _mask(known=[(20, 20)], trail_points=[(80, 80)])
    assert _explored(mask, 20, 20)
    assert _explored(mask, 80, 80)
    assert not _explored(mask, 50, 50)


def test_is_empty_with_no_discovery_state() -> None:
    assert not any(_mask())


def test_clamps_reveals_at_the_map_edge() -> None:
    assert any(_mask(home=(0, 0)))


def test_movement_trails_reveal_the_segment_between_points() -> None:
    start, end = (10, 50), (30, 50)
    assert _explored(_mask(trail_points=[start, end], travel_routes=[[start, end]]), 20, 50)


def test_legacy_discovery_hops_reveal_no_corridor() -> None:
    assert not _explored(_mask(trail_points=[(10, 10), (90, 90)]), 50, 50)


def test_wire_to_tile_matches_the_atlas_projection() -> None:
    # Wire 0-160 spans 80 tiles of 2 units; a coordinate belongs to the tile it falls in.
    assert [wire_to_tile(c, TILES) for c in (0, 1.99, 2, 80, 159.9, 160, -5)] == [0, 0, 1, 40, 79, 79, 0]
