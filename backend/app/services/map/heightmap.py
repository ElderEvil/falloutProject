"""Generator v2 terrain: an elevation field with mountain ranges, lakes and rivers, and biomes read from it.

Pure and deterministic like v1 (world_generation.py owns the contract). Any change here that alters output needs
a new generator version. The recipe's anchors (every vault slot and catalog place) are kept on passable ground: the
elevation near each is eased into the buildable band before anything is classified, so terrain never lands water or
mountains on a vault or a place.
"""

from __future__ import annotations

import heapq
import math
from collections.abc import Callable, Iterable, Sequence
from itertools import pairwise
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.services.map.world_generation import PublicAnchor, TerrainType, WorldRecipe

Point = tuple[float, float]

# Shares of the map, by elevation or moisture quantile.
SEA = 0.035
MOUNTAINS = 0.07
HILLS = 0.16
FOREST = 0.17
RUINS = 0.12
# Rivers start where this many cells drain through one; shorter streams are not drawn.
RIVER_FLOW = 70
MIN_RIVER_CELLS = 6
# Drawn river width in registry units (the map is 100 wide, ~20 px per unit on a 2048 px plate): a spring is
# a 2-3 px thread, a trunk river 8-9 px, and a mouth into a lake flares to ~12 px.
RIVER_MIN_WIDTH = 0.12
RIVER_MAX_WIDTH = 0.45
RIVER_MOUTH_WIDTH = 0.6
RIVER_FULL_FLOW = 4000
# Hack's law: a river's own basin grows about as its length ** 1.7; HACK_SPAN cells double a head's length.
HACK_EXPONENT = 1.7
HACK_SPAN = 4
# Meanders: a sideways drift of 3-7 px over a 50-120 px wavelength on flat ground, damped on slopes.
MEANDER_AMPLITUDE = (0.15, 0.35)
MEANDER_WAVELENGTH = (2.4, 6.0)
MEANDER_STEEP = 40  # elevation bytes per cell at which a valley is too steep to wander
# Anchors flatten the land within this many cells; the inner cells are fully clamped.
ANCHOR_RADIUS = 2.5
ANCHOR_CORE = 1.5
BAND_MARGIN = 0.02

NEIGHBOURS = ((-1, -1), (0, -1), (1, -1), (-1, 0), (1, 0), (-1, 1), (0, 1), (1, 1))


def _field(recipe: WorldRecipe, stream: str, frequency: float, octaves: int = 4) -> list[float]:
    from app.services.map.world_generation import _stream, _value_noise_field

    cfg = recipe.config
    return _value_noise_field(cfg.width, cfg.height, _stream(recipe, stream), octaves, frequency, 2.0, 0.5)


def _quantile(values: list[float], q: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, max(0, int(q * len(ordered))))]


def _smoothstep(lo: float, hi: float, value: float) -> float:
    t = min(1.0, max(0.0, (value - lo) / (hi - lo)))
    return t * t * (3 - 2 * t)


def raw_elevation(recipe: WorldRecipe) -> list[float]:
    """Continental swell plus ridged ranges where a slow 'range' field is high, normalised to 0-1."""
    continent = _field(recipe, "v2:continent", 0.025)
    ridges = _field(recipe, "v2:ridges", 0.05)
    ranges = _field(recipe, "v2:ranges", 0.018, octaves=2)
    elevation = []
    for c, r, m in zip(continent, ridges, ranges, strict=True):
        ridge = (1 - abs(2 * r - 1)) ** 2
        elevation.append(0.62 * c + 0.55 * ridge * _smoothstep(0.5, 0.72, m))
    lo, hi = min(elevation), max(elevation)
    return [(e - lo) / ((hi - lo) or 1.0) for e in elevation]


def anchor_cells(recipe: WorldRecipe) -> list[int]:
    """The cell each anchor stands in."""
    cfg = recipe.config
    return [
        min(cfg.height - 1, int(a.coord_y * cfg.height / 100)) * cfg.width
        + min(cfg.width - 1, int(a.coord_x * cfg.width / 100))
        for a in recipe.anchors
    ]


def keep_anchors_clear(recipe: WorldRecipe, elevation: list[float], lo: float, hi: float) -> list[float]:
    """Ease elevation near every anchor into [lo, hi]: fully inside the core, fading out to the radius."""
    cfg = recipe.config
    out = list(elevation)
    reach = math.ceil(ANCHOR_RADIUS)
    for anchor in recipe.anchors:
        ax, ay = anchor.coord_x * cfg.width / 100, anchor.coord_y * cfg.height / 100
        for y in range(max(0, int(ay) - reach), min(cfg.height, int(ay) + reach + 1)):
            for x in range(max(0, int(ax) - reach), min(cfg.width, int(ax) + reach + 1)):
                d = math.hypot(x + 0.5 - ax, y + 0.5 - ay)
                if d > ANCHOR_RADIUS:
                    continue
                i = y * cfg.width + x
                weight = 1.0 if d <= ANCHOR_CORE else 1 - _smoothstep(ANCHOR_CORE, ANCHOR_RADIUS, d)
                clamped = min(hi, max(lo, out[i]))
                out[i] += (clamped - out[i]) * weight
    return out


def _filled(elevation: list[float], width: int, height: int) -> list[float]:
    """Priority-flood depression filling, so every cell drains to the map edge (with a tiny gradient)."""
    filled = list(elevation)
    done = [False] * len(elevation)
    queue: list[tuple[float, int]] = []
    for i in range(len(elevation)):
        x, y = i % width, i // width
        if x in (0, width - 1) or y in (0, height - 1):
            heapq.heappush(queue, (filled[i], i))
            done[i] = True
    while queue:
        level, i = heapq.heappop(queue)
        x, y = i % width, i // width
        for dx, dy in NEIGHBOURS:
            nx, ny = x + dx, y + dy
            if 0 <= nx < width and 0 <= ny < height and not done[j := ny * width + nx]:
                done[j] = True
                filled[j] = max(filled[j], level + 1e-6)
                heapq.heappush(queue, (filled[j], j))
    return filled


def _downstream(filled: list[float], width: int, height: int) -> list[int]:
    """Each cell's steepest lower neighbour (D8), or -1 at an outlet on the edge."""
    out = [-1] * len(filled)
    for i in range(len(filled)):
        x, y = i % width, i // width
        best, drop = -1, 0.0
        for dx, dy in NEIGHBOURS:
            nx, ny = x + dx, y + dy
            if 0 <= nx < width and 0 <= ny < height:
                j = ny * width + nx
                slope = (filled[i] - filled[j]) / math.hypot(dx, dy)
                if slope > drop:
                    best, drop = j, slope
        out[i] = best
    return out


def rivers(elevation: list[float], water: set[int], width: int, height: int, avoid: set[int]) -> list[list[Point]]:
    """Polylines (registry coords) along cells that drain enough land, from each head down to water or the edge.

    Rivers are a drawn, fordable layer, not water cells, so a river never cuts a vault off. They never start in an
    anchor's cell, so no vault or place sits on a spring.
    """
    filled = _filled(elevation, width, height)
    down = _downstream(filled, width, height)
    flow = [1] * len(filled)
    for i in sorted(range(len(filled)), key=lambda k: -filled[k]):
        if down[i] >= 0:
            flow[down[i]] += flow[i]
    river = {i for i in range(len(flow)) if flow[i] >= RIVER_FLOW and i not in water}
    fed = {down[i] for i in river if down[i] >= 0}
    cell_x, cell_y = 100 / width, 100 / height
    lines: list[list[Point]] = []
    drawn: set[int] = set()
    for head in sorted(river - fed - avoid, key=lambda k: (-flow[k], k)):
        path, i = [head], head
        while (i := down[i]) >= 0 and i not in water and i not in drawn:
            path.append(i)
        if i >= 0:
            path.append(i)  # end in the lake, or join the river already drawn
        if len(path) < MIN_RIVER_CELLS:
            continue
        drawn.update(path)
        lines.append([(round((j % width + 0.5) * cell_x, 2), round((j // width + 0.5) * cell_y, 2)) for j in path])
    return lines


def river_widths(lines: Sequence[Sequence[Sequence[float]]]) -> list[list[float]]:
    """A width for every river point, from the flow the stored polylines imply.

    ``rivers()`` emits the biggest river first and a tributary always ends on a point of a river emitted
    before it, so walking the lines backwards settles each tributary before the river it joins. A head drains
    ``RIVER_FLOW`` cells; downstream a river's own basin grows by Hack's law, and each tributary adds its
    total where it joins. Width grows with the square root of flow, as a channel's does. A visual estimate,
    derived on read and never stored: the world and its checksum stay.
    """
    low, span = math.sqrt(RIVER_FLOW), math.sqrt(RIVER_FULL_FLOW) - math.sqrt(RIVER_FLOW)
    inflow: dict[tuple[float, float], int] = {}
    widths: list[list[float]] = [[] for _ in lines]
    for index in range(len(lines) - 1, -1, -1):
        flow, joined, out, last = float(RIVER_FLOW), 0, [], len(lines[index]) - 1
        for k, (x, y) in enumerate(lines[index]):
            # A line's last point is where it hands its water on, so whatever else joins there goes on too.
            joined += inflow.get((x, y), 0) if k < last else 0
            flow = RIVER_FLOW * (1 + k / HACK_SPAN) ** HACK_EXPONENT + joined
            share = min(1.0, max(0.0, (math.sqrt(flow) - low) / span))
            out.append(round(RIVER_MIN_WIDTH + (RIVER_MAX_WIDTH - RIVER_MIN_WIDTH) * share, 3))
        if lines[index]:
            ex, ey = lines[index][-1]
            inflow[ex, ey] = inflow.get((ex, ey), 0) + round(flow)
        widths[index] = out
    return widths


RiverCourse = tuple[list[tuple[float, float]], list[float]]


def _chaikin(points: list[tuple[float, float, float]], passes: int = 3) -> list[tuple[float, float, float]]:
    """Corner-cut ``(x, y, width)`` points three times, keeping both ends where they are."""
    for _ in range(passes):
        if len(points) < 3:
            break
        cut = [points[0]]
        for (ax, ay, aw), (bx, by, bw) in pairwise(points):
            cut.extend(
                (
                    (0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by, 0.75 * aw + 0.25 * bw),
                    (0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by, 0.25 * aw + 0.75 * bw),
                )
            )
        points = [*cut, points[-1]]
    return points


def _steepness(elevation: Sequence[int], width: int, height: int, x: float, y: float) -> float:
    """0 on flat ground to 1 in a steep valley, from the cell's largest step to a 4-neighbour."""
    if not elevation:
        return 0.0  # no relief recorded: treat the land as flat
    cx, cy = min(width - 1, int(x * width / 100)), min(height - 1, int(y * height / 100))
    here = elevation[cy * width + cx]
    steps = [
        abs(here - elevation[ny * width + nx])
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1))
        if 0 <= nx < width and 0 <= ny < height
    ]
    return min(1.0, max(steps, default=0) / MEANDER_STEEP)


def _meander(
    points: list[tuple[float, float, float]], seed: int, steep: Callable[[float, float], float]
) -> list[tuple[float, float, float]]:
    """Push each point sideways along a slow two-wave curve that fades to nothing at both ends."""
    if len(points) < 3:
        return points
    lengths = [0.0]
    for (ax, ay, _), (bx, by, _) in pairwise(points):
        lengths.append(lengths[-1] + math.hypot(bx - ax, by - ay))
    total = lengths[-1]
    golden = (seed * 0.6180339887) % 1
    wave = MEANDER_WAVELENGTH[0] + (MEANDER_WAVELENGTH[1] - MEANDER_WAVELENGTH[0]) * ((seed * 0.381966) % 1)
    low, high = MEANDER_AMPLITUDE
    out = [points[0]]
    for k in range(1, len(points) - 1):
        (px, py, _), (x, y, w), (nx, ny, _) = points[k - 1], points[k], points[k + 1]
        tx, ty = nx - px, ny - py
        norm = math.hypot(tx, ty) or 1.0
        s = lengths[k]
        fade = min(1.0, s / (wave / 2), (total - s) / (wave / 2))
        phase = 2 * math.pi * (s / wave + golden)
        swing = 0.75 * math.sin(phase) + 0.25 * math.sin(2.3 * phase + 1.0)
        amplitude = high - (high - low) * steep(x, y)
        shift = amplitude * swing * fade
        out.append((x - ty / norm * shift, y + tx / norm * shift, w))
    return [*out, points[-1]]


def _nearest_on(course: list[tuple[float, float, float]], x: float, y: float) -> tuple[float, float]:
    """The closest point to ``(x, y)`` on a course's centreline."""
    best, at = math.inf, (x, y)
    for (ax, ay, _), (bx, by, _) in pairwise(course):
        dx, dy = bx - ax, by - ay
        t = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / ((dx * dx + dy * dy) or 1.0)))
        qx, qy = ax + t * dx, ay + t * dy
        if (d := math.hypot(x - qx, y - qy)) < best:
            best, at = d, (qx, qy)
    return at


def river_courses(
    lines: Sequence[Sequence[Sequence[float]]],
    terrain: Sequence[str],
    elevation: Sequence[int],
    width: int,
    height: int,
) -> list[RiverCourse]:
    """The drawn shape of every river: smoothed, meandering, widening downstream, joined where rivers meet.

    One geometry for every painter: the atlas draws it as a ribbon and the plate guide paints it, so the two
    always agree. Derived from the stored rivers on read, so the world and its checksum stay as they are.
    """

    def cell(x: float, y: float) -> int:
        return min(height - 1, int(y * height / 100)) * width + min(width - 1, int(x * width / 100))

    owner: dict[tuple[float, float], int] = {}
    courses: list[list[tuple[float, float, float]]] = []
    for index, (line, widths) in enumerate(zip(lines, river_widths(lines), strict=True)):
        points = [(float(x), float(y), w) for (x, y), w in zip(line, widths, strict=True)]
        ex, ey, ew = points[-1]
        end = (ex, ey)
        cx, cy = cell(ex, ey) % width, cell(ex, ey) // width
        joins = owner.get(end)
        if terrain[cell(ex, ey)] == "water":
            points[-1] = (ex, ey, min(RIVER_MOUTH_WIDTH, ew * 1.4))
        elif joins is None and (cx in (0, width - 1) or cy in (0, height - 1)):
            # Stored outlets sit half a cell inland: run the river out through the frame.
            edge = min((ex, 0.0), (100 - ex, 1.0), (ey, 2.0), (100 - ey, 3.0))[1]
            points.append(((0.0, 100.0, ex, ex)[int(edge)], (ey, ey, 0.0, 100.0)[int(edge)], ew))
        course = _meander(_chaikin(points), index, lambda x, y: _steepness(elevation, width, height, x, y))
        if joins is not None:
            course[-1] = (*_nearest_on(courses[joins], ex, ey), course[-1][2])
        courses.append(course)
        for x, y in line:
            owner.setdefault((float(x), float(y)), index)
    return [([(round(x, 3), round(y, 3)) for x, y, _ in c], [round(w, 3) for _, _, w in c]) for c in courses]


def _distance_to(sources: set[int], width: int, height: int) -> list[int]:
    """Steps from the nearest source cell (4-connected BFS); far cells cap at width + height."""
    far = width + height
    dist = [far] * (width * height)
    frontier = list(sources)
    for i in frontier:
        dist[i] = 0
    while frontier:
        nxt = []
        for i in frontier:
            x, y = i % width, i // width
            for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                if 0 <= nx < width and 0 <= ny < height and dist[j := ny * width + nx] == far:
                    dist[j] = dist[i] + 1
                    nxt.append(j)
        frontier = nxt
    return dist


def generate_v2(recipe: WorldRecipe) -> tuple[list[TerrainType], list[int], list[list[Point]]]:
    """Terrain, elevation (one byte per cell) and rivers for a v2 recipe."""
    cfg = recipe.config
    width, height = cfg.width, cfg.height
    raw = raw_elevation(recipe)
    sea = _quantile(raw, SEA)
    peaks = _quantile(raw, 1 - MOUNTAINS)
    hills = _quantile(raw, 1 - MOUNTAINS - HILLS)
    elevation = keep_anchors_clear(recipe, raw, sea + BAND_MARGIN, peaks - BAND_MARGIN)

    water = {i for i, e in enumerate(elevation) if e < sea}
    anchors = set(anchor_cells(recipe))
    lines = rivers(elevation, water, width, height, anchors)
    wet = water | {int(y * height / 100) * width + int(x * width / 100) for line in lines for x, y in line}
    nearness = _distance_to(wet, width, height)
    damp = _field(recipe, "v2:moisture", 0.04)
    moisture = [m + 0.6 * math.exp(-d / 3) for m, d in zip(damp, nearness, strict=True)]
    rubble = _field(recipe, "v2:ruins", 0.05)

    land = [i for i in range(width * height) if i not in water and elevation[i] < hills]
    forest_cut = _quantile([moisture[i] for i in land], 1 - FOREST) if land else math.inf
    ruins_cut = _quantile([rubble[i] for i in land], 1 - RUINS) if land else math.inf

    terrain: list[TerrainType] = []
    for i, e in enumerate(elevation):
        if i in water:
            terrain.append("water")
        elif e >= peaks:
            terrain.append("mountains")
        elif e >= hills:
            terrain.append("hills")
        elif moisture[i] >= forest_cut:
            terrain.append("forest")
        elif rubble[i] >= ruins_cut:
            terrain.append("ruins")
        else:
            terrain.append("wasteland")
    _open_passes(recipe, terrain, elevation, hills)
    return terrain, [round(e * 255) for e in elevation], lines


def _open_passes(recipe: WorldRecipe, terrain: list[TerrainType], elevation: list[float], pass_height: float) -> None:
    """Cut a pass from every anchor walled off by mountains or water to the main land, in place.

    Ranges are noise, so one can close around a vault; rather than tune numbers per seed, the shortest way out is
    lowered to hill height (and a lake crossing becomes a ford). Breadth-first, so each pass is as short as possible.
    """
    from app.services.map.world_generation import _largest_traversable_component

    cfg = recipe.config
    width, height = cfg.width, cfg.height
    for start in anchor_cells(recipe):
        main = _largest_traversable_component(terrain, width, height)
        if start in main:
            continue
        previous = {start: start}
        frontier, end = [start], None
        while frontier and end is None:
            nxt = []
            for i in frontier:
                x, y = i % width, i // width
                for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                    if 0 <= nx < width and 0 <= ny < height and (j := ny * width + nx) not in previous:
                        previous[j] = i
                        if j in main:
                            end = j
                            break
                        nxt.append(j)
                if end is not None:
                    break
            frontier = nxt
        i = previous[end] if end is not None else start
        while i != start:
            if terrain[i] in ("mountains", "water"):
                terrain[i] = "hills" if terrain[i] == "mountains" else "wasteland"
                elevation[i] = min(elevation[i], pass_height)
            i = previous[i]


def validate_v2(recipe: WorldRecipe, terrain: list[TerrainType]) -> None:
    """Fail loudly unless every anchor is passable and reachable, and water and mountains stay in bounds."""
    from app.services.map.world_generation import _largest_traversable_component

    cfg = recipe.config
    reachable = _largest_traversable_component(terrain, cfg.width, cfg.height)
    stranded = [a.id for a, i in zip(recipe.anchors, anchor_cells(recipe), strict=True) if i not in reachable]
    if stranded:
        raise RuntimeError(f"anchors off the main reachable land: {stranded[:5]} ({len(stranded)} in all)")
    n = len(terrain)
    for kind, lo, hi in (("water", 0.01, 0.08), ("mountains", 0.02, 0.12)):
        share = terrain.count(kind) / n
        if not lo <= share <= hi:
            raise RuntimeError(f"{kind} covers {share:.1%} of the world, outside {lo:.0%}-{hi:.0%}")


def v2_anchors(places: Iterable[tuple[str, float, float]]) -> tuple[PublicAnchor, ...]:
    """Every vault slot, taken or free, then each registry place (id, x, y) where it stands.

    Places come from the live registry, not the catalog: seeding nudges a place off rows already there, so only
    the registry knows where each one is. The recipe stores these anchors, which keeps the world reproducible.
    """
    from app.services.map.world_generation import PublicAnchor
    from app.utils.vault_slots import all_slot_coords

    slots = [PublicAnchor(f"slot:{i}", x, y) for i, (x, y) in enumerate(all_slot_coords())]
    return (*slots, *(PublicAnchor(f"place:{key}", x, y) for key, x, y in places))
