"""Generator v2 terrain: an elevation field with mountain ranges, lakes and rivers, and biomes read from it.

Pure and deterministic like v1 (world_generation.py owns the contract). Any change here that alters output needs
a new generator version. The recipe's anchors (every vault slot and catalog place) are kept on passable ground: the
elevation near each is eased into the buildable band before anything is classified, so terrain never lands water or
mountains on a vault or a place.
"""

from __future__ import annotations

import heapq
import math
from functools import cache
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
    cell = 100 / width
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
        lines.append([(round((j % width + 0.5) * cell, 2), round((j // width + 0.5) * cell, 2)) for j in path])
    return lines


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


@cache
def v2_anchors() -> tuple[PublicAnchor, ...]:
    """Every vault slot, taken or free, and every catalog place: public placement the terrain must keep clear.

    Places use the seed's own placement (catalog coordinates for vaults, the name's schematic spot nudged off
    collisions for places), so the anchor set is a pure function of config and catalog, never of occupancy.
    """
    from app.services.map.world_generation import PublicAnchor
    from app.utils.place_seed import load_seed_entries
    from app.utils.places import collision_nudge, normalize_place_name, schematic_coords
    from app.utils.vault_slots import all_slot_coords

    anchors = [PublicAnchor(f"slot:{i}", x, y) for i, (x, y) in enumerate(all_slot_coords())]
    occupied: set[tuple[float, float]] = set()
    for entry in load_seed_entries():
        normalized = normalize_place_name(entry["name"])
        if entry["kind"] == "vault":
            x, y = float(entry["coord_x"]), float(entry["coord_y"])
        else:
            x, y = collision_nudge(schematic_coords(normalized), occupied)
        occupied.add((round(x, 1), round(y, 1)))
        anchors.append(PublicAnchor(f"place:{normalized}", x, y))
    return tuple(anchors)
