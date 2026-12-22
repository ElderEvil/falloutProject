"""Deterministic background roads on an existing world, independent of travel/occupancy.

Bump ROAD_VERSION when the recipe or geometry changes. Never bump the base world's
version for roads: it participates in terrain/slot seeds. All geometry is validated
here; the browser draws the persisted centerlines without smoothing them again.
"""

from __future__ import annotations

import hashlib
import heapq
import json
import math
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from functools import cache
from itertools import pairwise, starmap
from random import Random
from typing import Literal, cast

from app.schemas.world_snapshot import WorldRoadRead, WorldRoadsRead
from app.services.map.world_generation import TRAVEL_COST, TerrainType, _largest_traversable_component
from app.utils.world_terrain import BLOCKED

ROAD_VERSION = 7
MAX_ACCESS_LENGTH = 2.0  # Registry units (1.6 cells on the default 80 x 80 world).
# Country stroke in registry space (0.68 SVG / 1.6): a shorter spur grafts as a round-cap dot.
MIN_ACCESS_LENGTH = 0.425
# Largest casing is 1.36 SVG units: radius in registry space = 1.36 / 1.6 / 2.
# Extra clearance absorbs serialization rounding. Country roads use the same safe corridor.
ROAD_RADIUS = 0.426
Point = tuple[float, float]
RoadKind = Literal["highway", "country", "railroad"]
Clear = Callable[[Point, Point], bool]
# v2 routing: each elevation byte climbed or descended between cells costs this much extra per step,
# so highways follow valleys and passes instead of going straight over ridges.
SLOPE_COST = 1 / 3
# v6: high ground costs extra by itself, per elevation byte above HIGH_GROUND, so roads keep to valleys and skirt
# the hill bands around a range instead of threading its crest; only places up there pull a road in.
HIGH_GROUND = 140
ALTITUDE_COST = 1 / 15
# v5: a straightened stretch may not leave its ground by more than this many elevation bytes, so the simplifier
# cannot pull a valley route into a straight line over the ridge it went around.
GRADE_TOLERANCE = 5
# v5 network density on a planned world: loops between major places, and direct links between neighbouring places.
HUB_LOOPS = 24
STOP_LINKS = 28
STOP_LINK_RANGE = 20.0  # registry units
# v6: the atlas is a window on a wider country. Highways leave it toward each side from the nearest major place,
# and a few tracks run off the edge elsewhere, kept this far (registry units) from every other exit.
EDGE_TRACKS = 4
EDGE_SPACING = 20.0
# v7: a highway between major places bores through one short band of high ground (mountains, or elevation of at
# least BORE_GROUND; at most MAX_BORE registry units, no water) when that saves BORE_GAIN of its route's cost.
TUNNELS = 3
MAX_BORE = 10.0
BORE_GROUND = 170
BORE_GAIN = 0.35
_WATER = frozenset({"water"})


@dataclass(frozen=True)
class RoadPlan:
    """A v2 world's road brief: its elevation, the major places highways join, and the places country roads reach."""

    elevation: list[int]
    hubs: list[Point]
    stops: list[Point]


def _distance(a: Point, b: Point) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _mix(a: Point, b: Point, t: float) -> Point:
    return a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t


def _intersects(a: Point, b: Point, left: float, top: float, right: float, bottom: float) -> bool:
    """Segment/rectangle slab test; expanded water rectangles conservatively cover casing."""
    lo, hi = 0.0, 1.0
    for start, end, lower, upper in ((a[0], b[0], left, right), (a[1], b[1], top, bottom)):
        delta = end - start
        if delta == 0:
            if start < lower or start > upper:
                return False
            continue
        enter, leave = sorted(((lower - start) / delta, (upper - start) / delta))
        lo, hi = max(lo, enter), min(hi, leave)
        if lo > hi:
            return False
    return True


def _segment_clear(terrain: list[str], width: int, height: int, a: Point, b: Point, blocked: frozenset[str]) -> bool:
    """Check the entire segment and casing radius against the given blocked terrain."""
    radius = ROAD_RADIUS
    if any(not radius <= value <= 100 - radius for value in (*a, *b)):
        return False
    sx, sy = 100 / width, 100 / height
    for y in range(max(0, int((min(a[1], b[1]) - radius) / sy)), min(height, int((max(a[1], b[1]) + radius) / sy) + 1)):
        for x in range(
            max(0, int((min(a[0], b[0]) - radius) / sx)), min(width, int((max(a[0], b[0]) + radius) / sx) + 1)
        ):
            if terrain[y * width + x] in blocked and _intersects(
                a, b, x * sx - radius, y * sy - radius, (x + 1) * sx + radius, (y + 1) * sy + radius
            ):
                return False
    return True


def road_segment_clear(terrain: list[str], width: int, height: int, a: Point, b: Point) -> bool:
    """Check the entire segment and highway casing, not just sampled center points."""
    return _segment_clear(terrain, width, height, a, b, BLOCKED)


def _step_cost(cell: int, neighbor: int, terrain: list[str], width: int, elevation: list[int] | None) -> float:
    """One step between neighbouring cells: terrain, then with elevation the climb and the height of the ground."""
    run = math.hypot(neighbor % width - cell % width, neighbor // width - cell // width)
    step = run * TRAVEL_COST[cast("TerrainType", terrain[neighbor])]
    if elevation is not None:
        step += abs(elevation[neighbor] - elevation[cell]) * SLOPE_COST
        step += run * max(0, elevation[neighbor] - HIGH_GROUND) * ALTITUDE_COST
    return step


def _route(
    start: int, goal: int, land: set[int], terrain: list[str], width: int, elevation: list[int] | None = None
) -> list[int]:
    """Eight-neighbor A*, stable ties, no diagonal corner cutting; with elevation, climbing costs extra."""

    def distance(a: int, b: int) -> float:
        return math.hypot(a % width - b % width, a // width - b // width)

    queue = [(distance(start, goal), 0.0, start)]
    costs = {start: 0.0}
    parents: dict[int, int] = {}
    while queue:
        _, cost, cell = heapq.heappop(queue)
        if cost != costs[cell]:
            continue
        if cell == goal:
            path = [cell]
            while cell in parents:
                cell = parents[cell]
                path.append(cell)
            return path[::-1]
        x, y = cell % width, cell // width
        for dx, dy in ((-1, 0), (0, -1), (0, 1), (1, 0), (-1, -1), (-1, 1), (1, -1), (1, 1)):
            nx, ny = x + dx, y + dy
            neighbor = ny * width + nx
            if not 0 <= nx < width or ny < 0 or neighbor not in land:
                continue
            if dx and dy and (y * width + nx not in land or ny * width + x not in land):
                continue
            next_cost = cost + _step_cost(cell, neighbor, terrain, width, elevation)
            if next_cost < costs.get(neighbor, math.inf):
                costs[neighbor] = next_cost
                parents[neighbor] = cell
                heapq.heappush(queue, (next_cost + distance(neighbor, goal), next_cost, neighbor))
    return []


def _rail_geometry(points: list[Point], locked: set[Point], clear: Clear, straight: Clear | None = None) -> list[Point]:
    """Long surveyed tangents, with short 10-15 degree transition steps at bends.

    ``straight`` decides which spans may become one tangent (defaults to ``clear``); bends only need ``clear``.
    """
    straight = straight or clear
    tangents = [points[0]]
    i = 0
    while i < len(points) - 1:
        end = next((j for j in range(i + 1, len(points)) if points[j] in locked), len(points) - 1)
        while end > i + 1 and not straight(points[i], points[end]):
            end -= 1
        tangents.append(points[end])
        i = end
    result = [tangents[0]]
    for a, b, c in zip(tangents, tangents[1:], tangents[2:], strict=False):
        ab, bc = _distance(a, b), _distance(b, c)
        cosine = ((b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])) / (ab * bc)
        angle = math.degrees(math.acos(max(-1.0, min(1.0, cosine))))
        if angle <= 15 or b in locked:
            result.append(b)
            continue
        cut = min(4.0, ab / 4, bc / 4)
        entry, leave = _mix(b, a, cut / ab), _mix(b, c, cut / bc)
        steps = max(2, math.ceil(angle / 10))
        curve = [_mix(_mix(entry, b, j / steps), _mix(b, leave, j / steps), j / steps) for j in range(steps + 1)]
        result.extend(curve if all(starmap(clear, pairwise(curve))) else [b])
    result.append(tangents[-1])
    return [(round(x, 4), round(y, 4)) for x, y in result]


def _geometry(
    points: list[Point], locked: set[Point], clear: Clear, rng: Random, kind: RoadKind, straight: Clear | None = None
) -> list[Point]:
    """Bend the route itself, then interpolate land-safe curves through exact junctions."""
    straight = straight or clear
    if kind == "railroad":
        return _rail_geometry(points, locked, clear, straight)
    simplified = [points[0]]
    i = 0
    while i < len(points) - 1:
        end = min(i + 12, len(points) - 1)
        for j in range(i + 1, end):
            if points[j] in locked:
                end = j
                break
        while end > i + 1 and not straight(points[i], points[end]):
            end -= 1
        simplified.append(points[end])
        i = end

    # Give even a formerly straight corridor interior control points. A slow
    # lateral wave produces broad bends, not independent noisy tile offsets.
    anchors = [simplified[0]]
    for a, b in pairwise(simplified):
        if _distance(a, b) > 5:
            anchors.append(_mix(a, b, 0.5))
        anchors.append(b)
    phase = rng.uniform(0, math.tau)
    wavelength = rng.uniform(15, 24) if kind == "country" else rng.uniform(28, 40)
    amplitude = {"highway": 2.2, "country": 4.0, "railroad": 1.2}[kind]
    controls = anchors.copy()
    traveled = 0.0
    for i in range(1, len(anchors) - 1):
        a, b, c = anchors[i - 1 : i + 2]
        traveled += _distance(a, b)
        if b in locked:
            continue
        span = _distance(a, c)
        if span == 0:
            continue
        offset = min(amplitude, min(_distance(a, b), _distance(b, c)) * 0.65)
        offset *= math.sin(phase + traveled * math.tau / wavelength)
        for scale in (1.0, 0.5, 0.25):
            shifted = (b[0] - (c[1] - a[1]) / span * offset * scale, b[1] + (c[0] - a[0]) / span * offset * scale)
            if clear(controls[i - 1], shifted) and clear(shifted, c):
                controls[i] = shifted
                break

    curved = [controls[0]]
    for i, (a, b) in enumerate(pairwise(controls)):
        before, after = controls[max(0, i - 1)], controls[min(len(controls) - 1, i + 2)]
        steps = max(4, math.ceil(_distance(a, b) / 0.25))
        # Reduce tangent length beside water. At zero this is the already checked
        # straight span; no unconstrained browser smoothing can undo clearance.
        for tension in (1 / 6, 1 / 12, 0):
            c1 = (a[0] + (b[0] - before[0]) * tension, a[1] + (b[1] - before[1]) * tension)
            c2 = (b[0] - (after[0] - a[0]) * tension, b[1] - (after[1] - a[1]) * tension)
            curve = []
            for j in range(steps + 1):
                t = j / steps
                curve.append(
                    _mix(_mix(_mix(a, c1, t), _mix(c1, c2, t), t), _mix(_mix(c1, c2, t), _mix(c2, b, t), t), t)
                )
            if all(starmap(clear, pairwise(curve))):
                curved.extend(curve[1:])
                break
        else:
            raise ValueError("Curved road leaves its land corridor")
    return [(round(x, 4), round(y, 4)) for x, y in curved]


def generate_roads(
    *,
    terrain: list[str],
    width: int,
    height: int,
    seed: str,
    base_checksum: str,
    plan: RoadPlan | None = None,
) -> WorldRoadsRead:
    """Generate a bounded network from stored terrain; never regenerate that terrain.

    Without a plan (generator v1) hubs and branches are abstract, chosen from the terrain. A v2 world passes its
    plan: highways join the major places over the elevation, a country road reaches every other place, and the
    railroad runs between the two hubs farthest apart.
    """
    if width < 1 or height < 1 or len(terrain) != width * height or any(t not in TRAVEL_COST for t in terrain):
        raise ValueError("Invalid road terrain grid")

    @cache
    def center(cell: int) -> Point:
        return ((cell % width + 0.5) * 100 / width, (cell // width + 0.5) * 100 / height)

    def clear(a: Point, b: Point) -> bool:
        return road_segment_clear(terrain, width, height, a, b)

    land = _largest_traversable_component(cast("list[TerrainType]", terrain), width, height)
    land = {cell for cell in land if clear(center(cell), center(cell))}
    rng = Random(hashlib.blake2b(f"roads:2:{seed}".encode(), digest_size=16).digest())
    elevation = plan.elevation if plan is not None else None

    def route(start: int, goal: int) -> list[int]:
        return _route(start, goal, land, terrain, width, elevation)

    def straight(a: Point, b: Point) -> bool:
        """A span the simplifier may draw as one line: on land, and with elevation, level with its ground."""
        if not clear(a, b):
            return False
        if elevation is None:
            return True

        def ground(point: Point) -> int:
            x = min(width - 1, max(0, int(point[0] * width / 100)))
            y = min(height - 1, max(0, int(point[1] * height / 100)))
            return elevation[y * width + x]

        start, end = ground(a), ground(b)
        steps = max(2, math.ceil(_distance(a, b) / 0.5))
        return all(
            abs(ground(_mix(a, b, i / steps)) - (start + (end - start) * i / steps)) <= GRADE_TOLERANCE
            for i in range(1, steps)
        )

    def snap(point: Point) -> int:
        """The land cell a place stands on, or the nearest one (ties by index) when its own cell is unbuildable."""
        cell = min(height - 1, int(point[1] * height / 100)) * width + min(width - 1, int(point[0] * width / 100))
        return cell if cell in land else min(land, key=lambda c: (_distance(center(c), point), c))

    candidates = sorted(land)
    rng.shuffle(candidates)
    branch_candidates = [cell for cell in candidates if all(3 <= v <= 97 for v in center(cell))]
    # Interior hubs avoid a perimeter ring. Prefer ruins, but keep the network regional.
    interior = [cell for cell in candidates if all(8 <= v <= 92 for v in center(cell))]
    candidates = interior or candidates
    hubs: list[int] = list(dict.fromkeys(snap(p) for p in plan.hubs)) if plan is not None else []
    if candidates and plan is None:
        hubs.append(min(candidates, key=lambda c: _distance(center(c), (50, 50)) + (0 if terrain[c] == "ruins" else 8)))
    while plan is None and len(hubs) < 10:
        remaining = [c for c in candidates if all(_distance(center(c), center(h)) >= 18 for h in hubs)]
        if not remaining:
            break
        hubs.append(
            max(
                remaining,
                key=lambda c: (
                    min(_distance(center(c), center(h)) for h in hubs) * (1.15 if terrain[c] == "ruins" else 1)
                ),
            )
        )

    raw: list[tuple[RoadKind, list[int]]] = []
    network: set[int] = set(hubs[:1])
    connected = hubs[:1]
    pending = hubs[1:]
    while pending:
        start, goal = min(
            ((a, b) for a in pending for b in connected), key=lambda pair: _distance(center(pair[0]), center(pair[1]))
        )
        path = route(start, goal)
        if not path:
            raise ValueError("Required road hubs are disconnected")
        # Stop at the first existing road: no redundant parallel/overlapping tail.
        join = next(i for i, cell in enumerate(path) if cell in network)
        path = path[: join + 1]
        raw.append(("highway", path))
        network.update(path)
        connected.append(start)
        pending.remove(start)

    def cost(path: list[int]) -> float:
        return sum(_step_cost(a, b, terrain, width, elevation) for a, b in pairwise(path))

    def portals(a: Point, b: Point) -> tuple[int, int] | None:
        """The land cells either side of the one mountain run on the line a-b, when that run is a short bore."""
        steps = max(2, math.ceil(_distance(a, b) / 0.25))
        cells = list(
            dict.fromkeys(
                min(height - 1, int(y * height / 100)) * width + min(width - 1, int(x * width / 100))
                for x, y in (_mix(a, b, i / steps) for i in range(steps + 1))
            )
        )

        def high(cell: int) -> bool:
            return terrain[cell] == "mountains" or (elevation is not None and elevation[cell] >= BORE_GROUND)

        rock = [i for i, cell in enumerate(cells) if high(cell)]
        if not rock or rock[-1] - rock[0] + 1 != len(rock) or rock[0] == 0 or rock[-1] == len(cells) - 1:
            return None
        entry, exit_ = cells[rock[0] - 1], cells[rock[-1] + 1]
        if (
            any(terrain[cell] in BLOCKED and terrain[cell] != "mountains" for cell in cells)
            or not {entry, exit_} <= land
        ):
            return None
        if _distance(center(entry), center(exit_)) > MAX_BORE:
            return None
        # Snapping the portals to their cell centres moves the chord off the hub line;
        # reject it when that persisted bore would cross water (mountains are the point).
        if not _segment_clear(terrain, width, height, center(entry), center(exit_), _WATER):
            return None
        return entry, exit_

    def approach(portal: int) -> list[int]:
        """A road from a portal to the nearest network vertex, trimmed where it joins."""
        goal = min(sorted(network), key=lambda c: _distance(center(c), center(portal)))
        path = route(portal, goal)
        return path[: next(i for i, cell in enumerate(path) if cell in network) + 1] if path else []

    bores: set[int] = set()  # indices into raw: straight tunnels, drawn and travelled as they are
    used_portals: set[tuple[int, int]] = set()
    if plan is not None:
        for start, goal in sorted(
            ((a, b) for i, a in enumerate(hubs) for b in hubs[i + 1 :]),
            key=lambda pair: (_distance(center(pair[0]), center(pair[1])), pair),
        ):
            if len(bores) == TUNNELS:
                break
            if (cut := portals(center(start), center(goal))) is None:
                continue
            portal_pair = (min(cut), max(cut))
            if portal_pair in used_portals:
                continue
            around = cost(route(start, goal))
            sides = [route(start, cut[0]), route(cut[1], goal)]
            # Underground the road runs level: the bore costs its length in cells.
            bore = _distance(*map(center, cut)) * width / 100
            if not all(sides) or cost(sides[0]) + bore + cost(sides[1]) > around * (1 - BORE_GAIN):
                continue
            # Both approaches find the network as it stood, so neither portal mistakes the bore for its road.
            approaches = [approach(portal) for portal in cut]
            used_portals.add(portal_pair)
            bores.add(len(raw))
            raw.append(("highway", list(cut)))
            network.update(cut)
            for path in approaches:
                if len(path) > 1:
                    raw.append(("highway", path))
                    network.update(path)

    def leave(kind: RoadKind, edge: int) -> Point | None:
        """Run a road from an edge cell to the nearest network vertex; the exit point, or None if unreachable."""
        goal = min(sorted(network), key=lambda c: _distance(center(c), center(edge)))
        path = route(edge, goal)
        if len(path) < 2:
            return None
        join = next(i for i, cell in enumerate(path) if cell in network)
        raw.append((kind, path[: join + 1]))
        network.update(path[: join + 1])
        return center(edge)

    if plan is not None and network:
        rim = [c for c in sorted(land) if c % width in (0, width - 1) or c // width in (0, height - 1)]
        sides = {
            "north": [c for c in rim if c // width == 0],
            "south": [c for c in rim if c // width == height - 1],
            "west": [c for c in rim if c % width == 0],
            "east": [c for c in rim if c % width == width - 1],
        }
        exits: list[Point] = []
        for side, cells in sides.items():
            if not cells:
                continue
            along = 0 if side in ("north", "south") else 1  # the axis the side runs along
            hub = min(hubs, key=lambda h: min(_distance(center(h), center(c)) for c in cells))
            # Straight out from the hub: the side's cell level with it.
            edge = min(cells, key=lambda c: (abs(center(c)[along] - center(hub)[along]), c))
            if (point := leave("highway", edge)) is not None:
                exits.append(point)
        tracks = 0
        for edge in rng.sample(rim, len(rim)):
            if tracks == EDGE_TRACKS:
                break
            spaced = all(_distance(center(edge), point) >= EDGE_SPACING for point in exits)
            if spaced and (point := leave("country", edge)) is not None:
                exits.append(point)
                tracks += 1

    def link(start: int, goal: int, *, min_fresh: int, share: float) -> bool:
        """Add a country road between two network points when most of its route is a genuinely new corridor.

        The shared tails are trimmed so it joins the network without painting a duplicate road over it.
        """
        path = route(start, goal)
        fresh = [i for i, cell in enumerate(path) if cell not in network]
        if len(fresh) < max(min_fresh, len(path) * share) or fresh[0] == 0 or fresh[-1] == len(path) - 1:
            return False
        path = path[fresh[0] - 1 : fresh[-1] + 2]
        if any(cell in network for cell in path[1:-1]):
            return False
        raw.append(("country", path))
        network.update(path)
        return True

    # A few local loops when genuinely new corridors exist.
    loops = 0
    pairs = [(a, b) for i, a in enumerate(hubs) for b in hubs[i + 1 :]]
    for start, goal in sorted(pairs, key=lambda pair: _distance(center(pair[0]), center(pair[1]))):
        if plan is not None:
            accepted = link(start, goal, min_fresh=6, share=0.5)
        else:
            accepted = link(start, goal, min_fresh=8, share=0.65)
        loops += accepted
        if loops == (HUB_LOOPS if plan is not None else 4):
            break

    # Local branches attach to exact existing vertices. A few later branches can
    # join earlier ones, but a location being occupied never influences this list.
    @cache
    def centres(cell: int) -> Point:
        return center(cell)

    def nearest_network_distance(cell: int) -> float:
        """Distance from a candidate to the closest cell already in the network.

        Skipping pairs whose larger axis gap already exceeds the best distance
        found is exact, since Euclidean distance is never below the Chebyshev one.
        """
        cx, cy = centres(cell)
        best = math.inf
        for n in network:
            nx, ny = centres(n)
            if abs(cx - nx) >= best or abs(cy - ny) >= best:
                continue
            gap = _distance((cx, cy), (nx, ny))
            best = min(best, gap)
        return 0.0 if best is math.inf else best

    distances = {c: nearest_network_distance(c) for c in branch_candidates}
    # Exclusion is monotone, so mark it once per accepted branch instead of
    # re-measuring every candidate against hubs + branches on all 70 passes:
    # that scan alone was 18M distance calls and ~6 s per layer.
    excluded: set[int] = set()
    branches: list[int] = []
    for _ in range(70 if plan is None else 0):
        options = [c for c in branch_candidates if c not in excluded]
        if not options or not network:
            break
        start = max(
            options,
            key=lambda c: distances[c] * (1.2 if terrain[c] == "ruins" else 1),
        )
        goal = min(sorted(network), key=lambda c: _distance(centres(c), centres(start)))
        branches.append(start)
        for candidate in branch_candidates:
            if candidate not in excluded and _distance(centres(candidate), centres(start)) < 5.5:
                excluded.add(candidate)
        if _distance(centres(start), centres(goal)) < 3:
            continue
        path = route(start, goal)
        if not path:
            continue
        join = next(i for i, cell in enumerate(path) if cell in network)
        path = path[: join + 1]
        raw.append(("country", path))
        fresh = set(path) - network
        # Excluded candidates are never chosen again, so they need no update; for
        # the rest, Euclidean distance is at least the larger axis gap, so a
        # Chebyshev pre-check skips most of the remaining pairs exactly.
        for c in branch_candidates:
            if c in excluded:
                continue
            cx, cy = centres(c)
            best = distances[c]
            for n in fresh:
                nx, ny = centres(n)
                if abs(cx - nx) >= best or abs(cy - ny) >= best:
                    continue
                gap = _distance((cx, cy), (nx, ny))
                best = min(best, gap)
            distances[c] = best
        network.update(path)

    # A planned world reaches each of its places instead: the nearest network vertex, farthest places first so
    # later spurs can join earlier ones. A place within a driveway of the network is left to its access spur.
    stops = [snap(p) for p in plan.stops] if plan is not None and network else []
    # The meander must not bend a road away from the places it serves: their cells stay fixed vertices.
    pinned: set[int] = set(hubs) if plan is not None else set()
    for start in sorted(
        dict.fromkeys(stops), key=lambda c: (-min(_distance(center(c), center(n)) for n in network), c)
    ):
        goal = min(sorted(network), key=lambda c: _distance(center(c), center(start)))
        if _distance(center(start), center(goal)) <= MAX_ACCESS_LENGTH:
            pinned.add(goal)
            continue
        path = route(start, goal)
        if not path:
            continue
        join = next(i for i, cell in enumerate(path) if cell in network)
        raw.append(("country", path[: join + 1]))
        network.update(path[: join + 1])

    # Village roads: neighbouring places join each other directly when that opens a new corridor, so the network
    # gains loops where people live instead of ending every spur at a single place.
    links = Counter[int]()
    placed = sorted(dict.fromkeys(stops))
    nearby = sorted(
        (
            (a, b)
            for i, a in enumerate(placed)
            for b in placed[i + 1 :]
            if _distance(center(a), center(b)) <= STOP_LINK_RANGE
        ),
        key=lambda pair: (_distance(center(pair[0]), center(pair[1])), pair),
    )
    added = 0
    for start, goal in nearby:
        if added == STOP_LINKS or links[start] >= 2 or links[goal] >= 2:
            continue
        if link(start, goal, min_fresh=5, share=0.6):
            links.update((start, goal))
            added += 1

    # A sparse rail trunk and feeder, independent of the road network. Crossings
    # are background cartography, not stations, overpasses, or new travel rules.
    rail_rng = Random(hashlib.blake2b(f"rails:2:{seed}".encode(), digest_size=16).digest())
    if plan is not None and len(hubs) > 1:
        start, end = max(
            ((a, b) for i, a in enumerate(hubs) for b in hubs[i + 1 :]),
            key=lambda pair: _distance(center(pair[0]), center(pair[1])),
        )
        trunk = route(start, end)
        if len(trunk) > 1:
            raw.append(("railroad", trunk))
    elif len(candidates) > 1:
        start = min(candidates, key=lambda c: sum(center(c)))
        end = max(candidates, key=lambda c: sum(center(c)))
        trunk = route(start, end)
        if len(trunk) > 1:
            raw.append(("railroad", trunk))
            start = max(candidates, key=lambda c: center(c)[0] - center(c)[1])
            goal = min(trunk, key=lambda c: _distance(center(c), center(start)))
            feeder = route(start, goal)
            if len(feeder) > 1:
                rail_cells = set(trunk)
                join = next(i for i, cell in enumerate(feeder) if cell in rail_cells)
                if join:
                    raw.append(("railroad", feeder[: join + 1]))

    # Road and rail junctions stay exact within their own network. Crossing a road
    # must not force a railway to adopt that road's curve (or vice versa).
    counts = Counter((kind == "railroad", cell) for kind, path in raw for cell in path)
    locks = {
        rail: {center(cell) for (is_rail, cell), count in counts.items() if count > 1 and is_rail == rail}
        for rail in (False, True)
    }
    locks[False] |= {center(cell) for cell in pinned}
    segments: list[WorldRoadRead] = []
    for i, (kind, path) in enumerate(raw):
        if len(path) < 2:
            continue
        if i in bores:
            points = [(round(x, 4), round(y, 4)) for x, y in map(center, path)]
            segments.append(WorldRoadRead(id=f"road-{i}", kind=kind, points=points, tunnel=True))
            continue
        points = _geometry(
            [center(c) for c in path],
            locks[kind == "railroad"],
            clear,
            rail_rng if kind == "railroad" else rng,
            kind,
            straight,
        )
        if not all(starmap(clear, pairwise(points))):
            raise ValueError("Road geometry leaves its land corridor")
        segments.append(WorldRoadRead(id=f"road-{i}", kind=kind, points=points))
    payload = {
        "version": ROAD_VERSION,
        "base_checksum": base_checksum,
        "segments": [s.model_dump(mode="json", exclude_none=True) for s in segments],
    }
    checksum = hashlib.blake2b(
        json.dumps(payload, sort_keys=True, separators=(",", ":")).encode(), digest_size=16
    ).hexdigest()
    return WorldRoadsRead(version=ROAD_VERSION, base_checksum=base_checksum, checksum=checksum, segments=segments)


def place_on_road(origin: Point, vertices: set[Point]) -> bool:
    """True when the coordinate already stands on a road vertex closer than a visible driveway."""
    return any(_distance(origin, point) <= MIN_ACCESS_LENGTH for point in vertices)


def place_access_road(
    *,
    terrain: list[str],
    width: int,
    height: int,
    origin: Point,
    land: set[int],
    vertices: set[Point],
    location_id: str,
) -> WorldRoadRead | None:
    """Join an exact public registry coordinate to a persisted road vertex on land."""
    from uuid import UUID

    def clear(a: Point, b: Point) -> bool:
        return road_segment_clear(terrain, width, height, a, b)

    def tile(p: Point) -> int:
        return min(height - 1, int(p[1] * height / 100)) * width + min(width - 1, int(p[0] * width / 100))

    def center(cell: int) -> Point:
        return ((cell % width + 0.5) * 100 / width, (cell // width + 0.5) * 100 / height)

    if place_on_road(origin, vertices):
        return None
    if not clear(origin, origin):
        return None
    start = tile(origin)
    if start not in land or not clear(origin, center(start)):
        return None
    targets = sorted(
        (p for p in vertices if _distance(origin, p) <= MAX_ACCESS_LENGTH), key=lambda p: (_distance(origin, p), p)
    )
    goal = next((p for p in targets if tile(p) in land and clear(center(tile(p)), p)), None)
    if goal is None:
        return None
    path = _route(start, tile(goal), land, terrain, width)
    if not path:
        return None
    points = [origin]
    for point in [*(center(c) for c in path), goal]:
        if point != points[-1]:
            points.append(point)
    if len(points) == 1:
        points.append(goal)
    if not all(starmap(clear, pairwise(points))):
        return None
    # Short driveways need direct tangents and restrained bends, without the
    # decorative meanders used on long country roads. Reuse the rail simplifier.
    points = _rail_geometry(points, set(), clear)
    if sum(starmap(_distance, pairwise(points))) > MAX_ACCESS_LENGTH:
        return None
    if not all(starmap(clear, pairwise(points))):
        return None
    return WorldRoadRead(id=f"access-{location_id}", location_id=UUID(location_id), kind="country", points=points)
