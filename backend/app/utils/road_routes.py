"""Road routing for targeted legs: found roads at ROAD_TIME, short off-road links at walking pace.

Registry space (0-100). Roads come from the stored snapshot payload; a road segment counts as found once
any of its points lies on an explored tile of the vault's fog mask, and then the whole segment may be
walked (walking it reveals the rest). Off-road walking keeps today's speed, so a road only ever helps:
the result is the cheaper of the straight walk and the best road route (EXPEDITION_MAP_CONTRACT.md DD3).
"""

from __future__ import annotations

import collections
import heapq
import itertools
import math
from dataclasses import dataclass
from typing import TYPE_CHECKING

from app.utils import world_terrain

if TYPE_CHECKING:
    from app.utils.world_terrain import TerrainSnapshot

Point = tuple[float, float]

#: Time on a road relative to walking off it (measured on the default world, 2026-12-17).
ROAD_TIME = 0.5
#: Longest off-road walk to join or leave a road, in registry units.
LINK = 6.0

#: Tollbooths sit on road vertices shared by two or more roads, at least BOOTH_GAP apart and BOOTH_CLEARANCE from
#: every vault slot, so no vault starts at a gang's door (measured: 21 booths on the default world).
BOOTH_GAP = 12.0
BOOTH_CLEARANCE = 5.0

# One graph per roads checksum: vertex -> [(neighbour, length, segment index)], plus each segment's points.
_graphs: dict[str, tuple[dict[Point, list[tuple[Point, float, int]]], list[list[Point]]]] = {}


def _graph(roads: dict) -> tuple[dict[Point, list[tuple[Point, float, int]]], list[list[Point]]]:
    checksum = roads["checksum"]
    if (cached := _graphs.get(checksum)) is not None:
        return cached
    edges: dict[Point, list[tuple[Point, float, int]]] = {}
    segments: list[list[Point]] = []
    for segment in roads["segments"]:
        if segment["kind"] == "railroad":
            continue
        index = len(segments)
        points = [(round(x, 4), round(y, 4)) for x, y in segment["points"]]
        segments.append(points)
        for a, b in itertools.pairwise(points):
            length = math.dist(a, b)
            edges.setdefault(a, []).append((b, length, index))
            edges.setdefault(b, []).append((a, length, index))
    _graphs[checksum] = (edges, segments)
    return edges, segments


def _explored_at(point: Point, explored: bytes | bytearray, tiles: int) -> bool:
    x = min(tiles - 1, max(0, int(point[0] / 100 * tiles)))
    y = min(tiles - 1, max(0, int(point[1] / 100 * tiles)))
    return explored[y * tiles + x] == 1


def _found(segments: list[list[Point]], explored: bytes | bytearray, tiles: int) -> set[int]:
    """Segments with at least one point on an explored tile."""
    return {index for index, points in enumerate(segments) if any(_explored_at(p, explored, tiles) for p in points)}


@dataclass(frozen=True)
class Booth:
    """A raider tollbooth on a road vertex. Tier 1 on country roads, 2 on a highway, 3 where highways meet."""

    id: str
    point: Point
    tier: int


_booths: dict[str, tuple[Booth, ...]] = {}


def booths(roads: dict | None, slots: list[Point]) -> tuple[Booth, ...]:
    """The world's tollbooths, derived from the roads alone: same roads, same booths, on every server."""
    if not roads:
        return ()
    checksum = roads["checksum"]
    if (cached := _booths.get(checksum)) is not None:
        return cached
    _, segments = _graph(roads)
    kinds = [segment["kind"] for segment in roads["segments"] if segment["kind"] != "railroad"]
    shared: dict[Point, collections.Counter[str]] = collections.defaultdict(collections.Counter)
    for kind, points in zip(kinds, segments, strict=True):
        for point in set(points):
            shared[point][kind] += 1
    picked: list[Booth] = []
    for point in sorted(v for v, roads_here in shared.items() if roads_here.total() >= 2):
        if any(math.dist(point, slot) < BOOTH_CLEARANCE for slot in slots):
            continue
        if any(math.dist(point, booth.point) < BOOTH_GAP for booth in picked):
            continue
        highways = shared[point]["highway"]
        tier = 3 if highways >= 2 else 2 if highways else 1
        picked.append(Booth(id=f"booth-{point[0]:.2f}-{point[1]:.2f}", point=point, tier=tier))
    _booths[checksum] = tuple(picked)
    return _booths[checksum]


def visible(found: tuple[Booth, ...], explored: bytes | bytearray, tiles: int) -> list[Booth]:
    """Booths on explored tiles: the only ones a vault may see, on the atlas or in a route preview."""
    return [booth for booth in found if _explored_at(booth.point, explored, tiles)]


def on_route(found: list[Booth], route: list[list[float]] | None) -> list[Booth]:
    """Booths the route passes, in walking order. Routes list every road vertex they walk, booths included."""
    if not route:
        return []
    at = {booth.point: booth for booth in found}
    order = [at[point] for x, y, *_ in route if (point := (round(x, 4), round(y, 4))) in at]
    return list(dict.fromkeys(order))


def line_clear(snapshot: TerrainSnapshot, a: Point, b: Point) -> bool:
    """True when the straight walk is on land all the way, sampled like movement (every half unit)."""
    steps = max(1, int(math.dist(a, b) / 0.5))
    return not any(
        world_terrain.is_blocked(snapshot, a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps)
        for i in range(steps + 1)
    )


def plan(
    snapshot: TerrainSnapshot,
    roads: dict | None,
    explored: bytes | bytearray,
    tiles: int,
    start: Point,
    goal: Point,
    held: Point | None = None,
) -> tuple[list[Point], float] | None:
    """The cheapest way from start to goal as (waypoints, walking-equivalent distance), or None.

    None means neither a land-clear straight walk nor a found-road route exists; callers keep the legacy
    straight-line movement then. Distance counts road length at ROAD_TIME. A gang *held* at a tollbooth owns
    the road within LINK of it: those vertices are never walked, joined or left from, and the start may cross up
    to twice LINK off-road to get past them, so going around always costs a walk off the road.
    """
    direct = math.dist(start, goal) if line_clear(snapshot, start, goal) else math.inf
    best: tuple[list[Point], float] | None = ([start, goal], direct) if direct < math.inf else None
    if not roads:
        return best
    edges, segments = _graph(roads)
    found = _found(segments, explored, tiles)
    avoid = {v for v in edges if held is not None and math.dist(v, held) <= LINK}
    usable = {v for v, links in edges.items() if v not in avoid and any(index in found for _, _, index in links)}

    def links(point: Point, reach: float = LINK) -> dict[Point, float]:
        return {v: d for v in usable if (d := math.dist(point, v)) <= reach and line_clear(snapshot, point, v)}

    exits = links(goal)
    if not exits:
        return best
    cost = links(start, LINK if held is None else 2 * LINK)
    previous: dict[Point, Point] = {}
    queue = [(d, v) for v, d in cost.items()]
    heapq.heapify(queue)
    while queue:
        d, v = heapq.heappop(queue)
        if d > cost[v] or (best is not None and d >= best[1]):
            continue
        for w, length, index in edges[v]:
            if index not in found or w in avoid:
                continue
            nd = d + length * ROAD_TIME
            if nd < cost.get(w, math.inf):
                cost[w] = nd
                previous[w] = v
                heapq.heappush(queue, (nd, w))
    via = min(((cost[v] + d, v) for v, d in exits.items() if v in cost), default=None)
    if via is None or (best is not None and via[0] >= best[1]):
        return best
    path = [via[1]]
    while path[-1] in previous:
        path.append(previous[path[-1]])
    return [start, *reversed(path), goal], via[0]


def roam(
    snapshot: TerrainSnapshot,
    roads: dict | None,
    explored: bytes | bytearray,
    tiles: int,
    start: Point,
    heading: float,
    reach: float,
) -> list[Point] | None:
    """A roam's road path: the farthest aim along *heading*, out to twice *reach*, that found roads get to in
    the time it takes to walk *reach*. None when no road does better than walking straight."""
    radians = math.radians(heading)
    for stretch in (2.0, 1.75, 1.5, 1.25, 1.0):
        aim = (start[0] + math.sin(radians) * reach * stretch, start[1] - math.cos(radians) * reach * stretch)
        if world_terrain.is_blocked(snapshot, *aim):
            continue
        planned = plan(snapshot, roads, explored, tiles, start, aim)
        if planned is not None and len(planned[0]) > 2 and planned[1] <= reach:
            return planned[0]
    return None


def timed(points: list[Point], hours_per_unit: float) -> list[list[float]]:
    """A planned path as stored on a leg: [[x, y, hours to reach it], ...].

    The first and last hops of a road route are off-road links; every hop between them is road.
    """
    last = len(points) - 2
    out = [[points[0][0], points[0][1], 0.0]]
    for i, (a, b) in enumerate(itertools.pairwise(points)):
        pace = 1.0 if i in (0, last) else ROAD_TIME
        out.append([b[0], b[1], out[-1][2] + math.dist(a, b) * pace * hours_per_unit])
    return out


def position(route: list[list[float]], hours: float) -> Point:
    """Where a leg stands *hours* after it began, clamped to its ends."""
    if hours <= 0:
        return route[0][0], route[0][1]
    for (ax, ay, ah), (bx, by, bh) in itertools.pairwise(route):
        if hours <= bh:
            t = (hours - ah) / (bh - ah) if bh > ah else 1.0
            return ax + (bx - ax) * t, ay + (by - ay) * t
    return route[-1][0], route[-1][1]


def hours_at(route: list[list[float]], point: Point) -> float:
    """How far along a leg (in hours) the point nearest *point* lies."""
    best = (math.inf, 0.0)
    for (ax, ay, ah), (bx, by, bh) in itertools.pairwise(route):
        span = (bx - ax) ** 2 + (by - ay) ** 2
        t = 0.0 if span == 0 else max(0.0, min(1.0, ((point[0] - ax) * (bx - ax) + (point[1] - ay) * (by - ay)) / span))
        gap = math.dist(point, (ax + (bx - ax) * t, ay + (by - ay) * t))
        if gap < best[0]:
            best = (gap, ah + (bh - ah) * t)
    return best[1]


def rest(route: list[list[float]], hours: float) -> list[list[float]]:
    """The part of a leg still ahead after *hours*, timed from where the walker stands."""
    here = position(route, hours)
    return [[here[0], here[1], 0.0], *([x, y, h - hours] for x, y, h in route if h > hours)]


def back(route: list[list[float]], hours: float) -> list[list[float]]:
    """The way home along the part of a leg walked in *hours*: reversed, timed from where the walker stands."""
    here = position(route, hours)
    walked = [[here[0], here[1], hours], *([x, y, h] for x, y, h in reversed(route) if h < hours)]
    return [[x, y, hours - h] for x, y, h in walked]
