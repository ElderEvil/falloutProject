"""Grow a generated atlas one chunk at a time.

The atlas is cut into 3x3 chunks and every later chunk joins that grid. Land that
already exists is never changed: a new chunk matches the heights along its seams,
takes over the rivers that used to run off the map there, and sites its places and
roads with the atlas rules. A world is therefore fully described by its blueprint
and the ordered list of chunks added to it.
"""

from __future__ import annotations

import heapq
import itertools
import json
import math
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

from terrain_atlas import generator as g

ATLAS_CHUNKS = 3
CHUNK_UNITS = 100.0 / ATLAS_CHUNKS
THEMES_PATH = Path(__file__).resolve().parent / "data" / "themes.json"
SEAM_BLEND = 0.7  # share of a chunk over which a neighbour's land fades into the new theme
LAKE_SHARE = 0.03
BASIN_SHARE = 0.02
CRATER_LAKE_REACH = 0.62  # of the crater radius
RENAMES = ("New", "Old", "Upper", "Lower", "Second", "Lost")
BANK_RISE = (0.014, 0.04)
THEME_FIELDS = ("base_height", "relief", "ridge", "moisture", "temperature")
SIDES = ((-1, 0), (1, 0), (0, -1), (0, 1))
AROUND = (*SIDES, (-1, -1), (1, -1), (-1, 1), (1, 1))
WIND_REACH = 0.25

Coord = tuple[int, int]


@dataclass(frozen=True)
class Crater:
    radius: float
    depth: float
    strength: float


@dataclass(frozen=True)
class Theme:
    region: g.RegionBlueprint
    crater: Crater | None = None
    water_share: float = 0.0  # part of the chunk that should lie under the sea
    beside: tuple[str, ...] = ()  # biomes this land plausibly borders; "water" for open water


@dataclass
class Chunk:
    region_ids: list[str]
    elevation: list[float]
    water: list[float]
    biome: list[int]
    river: bytearray
    moisture: list[float]
    temperature: list[float]


@dataclass
class ChunkWorld:
    blueprint: g.TerrainBlueprint
    cells: int
    chunks: dict[Coord, Chunk]
    regions: dict[str, g.RegionBlueprint]
    places: list[g.GeneratedPlace]
    roads: list[g.RouteLine]
    rails: list[g.RouteLine]
    junctions: list[tuple[str, g.Point]]
    rivers: list[g.RiverLine]
    # Rivers that leave the map: world cell -> flow. The chunk added there continues them.
    exits: dict[Coord, float]
    max_flow: float
    themes: dict[Coord, str] = field(default_factory=dict)
    craters: list[tuple[str, g.Point, Crater]] = field(default_factory=list)


@dataclass
class _Window:
    """The 3x3 block of chunks around a new one, on the atlas grid and its 0..100 units."""

    size: int
    n: int
    origin: Coord
    known: bytearray
    elevation: list[float]
    water: list[float]
    biome: list[int]
    river: bytearray
    moisture: list[float]
    temperature: list[float]
    region_ids: list[str]

    def is_new(self, x: int, y: int) -> bool:
        return self.n <= x < 2 * self.n and self.n <= y < 2 * self.n


def load_themes(path: Path = THEMES_PATH) -> dict[str, Theme]:
    square = [[0, 0], [1, 0], [1, 1], [0, 1]]
    themes = {}
    for data in json.loads(path.read_text(encoding="utf-8")):
        crater = data.get("crater")
        region = g.parse_region({"polygon": square, "label": [0, 0], **data})
        themes[region.id] = Theme(
            region, Crater(**crater) if crater else None, data.get("water_share", 0.0), tuple(data["beside"])
        )
    return themes


def from_atlas(world: g.GeneratedTerrain) -> ChunkWorld:
    blueprint = world.blueprint
    if blueprint.width != blueprint.height or blueprint.width % ATLAS_CHUNKS:
        raise ValueError(f"Chunks need a square atlas whose side divides by {ATLAS_CHUNKS}")
    size = blueprint.width
    n = size // ATLAS_CHUNKS
    river = bytearray(size * size)
    exits: dict[Coord, float] = {}
    for line in world.rivers:
        cells = [g._cell_for_point(x, y, size, size) for x, y in line.points]
        for cell in cells:
            river[cell] = 0 if world.water_level[cell] > 0 else 1
        x, y = cells[-1] % size, cells[-1] // size
        if river[cells[-1]] and (x in (0, size - 1) or y in (0, size - 1)):
            exits[x, y] = world.flow[cells[-1]]
    region_ids = [blueprint.regions[index].id for index in world.region_index]
    chunks = {}
    for cx, cy in itertools.product(range(ATLAS_CHUNKS), repeat=2):
        index = [(cy * n + y) * size + cx * n + x for y in range(n) for x in range(n)]
        chunks[cx, cy] = Chunk(
            [region_ids[i] for i in index],
            [world.elevation[i] for i in index],
            [world.water_level[i] for i in index],
            [world.biome[i] for i in index],
            bytearray(river[i] for i in index),
            [world.moisture[i] for i in index],
            [world.temperature[i] for i in index],
        )
    return ChunkWorld(
        blueprint=blueprint,
        cells=n,
        chunks=chunks,
        regions={region.id: region for region in blueprint.regions},
        places=list(world.places),
        roads=list(world.roads),
        rails=list(world.rails),
        junctions=list(world.junctions),
        rivers=list(world.rivers),
        exits=exits,
        max_flow=max((world.flow[i] for i in range(size * size) if river[i]), default=1.0),
    )


def add_chunk(world: ChunkWorld, cx: int, cy: int, theme_id: str | None = None) -> None:
    """Generate the chunk at grid position (cx, cy). The atlas covers (0, 0) to (2, 2)."""
    if (cx, cy) in world.chunks:
        raise ValueError(f"Chunk {cx},{cy} already exists")
    if not any((cx + dx, cy + dy) in world.chunks for dx, dy in SIDES):
        raise ValueError(f"Chunk {cx},{cy} does not touch the map")
    themes = load_themes()
    if theme_id is None:
        theme_id = _pick_theme(world, cx, cy, themes)
    elif theme_id not in themes:
        raise ValueError(f"Unknown theme {theme_id!r}; choose from {', '.join(themes)}")
    theme = themes[theme_id]
    key = f"{cx}-{cy}".replace("--", "-m") if cx >= 0 else f"m{-cx}-{cy}".replace("--", "-m")
    blueprint = replace(world.blueprint, seed=f"{world.blueprint.seed}:{cx},{cy}", places=())
    region = _chunk_region(world, theme.region, f"{theme_id}-{key}", cx, cy)
    world.regions[region.id] = region

    win = _window(world, cx, cy)
    climate = _shape_land(win, world, theme, blueprint)
    rivers = _run_water(win, world, theme, climate, blueprint)
    _paint_biomes(win, world, climate, blueprint)
    n, size = win.n, win.size
    index = [y * size + x for y in range(n, 2 * n) for x in range(n, 2 * n)]
    for i in index:
        win.known[i] = 1
        win.region_ids[i] = region.id
    world.chunks[cx, cy] = Chunk(
        [region.id] * len(index),
        [win.elevation[i] for i in index],
        [win.water[i] for i in index],
        [win.biome[i] for i in index],
        bytearray(win.river[i] for i in index),
        [win.moisture[i] for i in index],
        [win.temperature[i] for i in index],
    )
    world.rivers.extend(rivers)
    world.themes[cx, cy] = theme_id
    if theme.crater:
        center = ((cx + 0.5) * CHUNK_UNITS, (cy + 0.5) * CHUNK_UNITS)
        world.craters.append((region.id, center, theme.crater))
    _settle(win, world, region, key, blueprint)


def _pick_theme(world: ChunkWorld, cx: int, cy: int, themes: dict[str, Theme]) -> str:
    """Prefer themes that fit the biomes painted along the border and the climate behind them."""
    n = world.cells
    near: list[g.RegionBlueprint] = []
    border: list[str] = []
    for dx, dy in SIDES:
        chunk = world.chunks.get((cx + dx, cy + dy))
        if chunk:
            for k in range(n):
                x = 0 if dx > 0 else n - 1 if dx < 0 else k
                y = 0 if dy > 0 else n - 1 if dy < 0 else k
                cell = y * n + x
                near.append(world.regions[chunk.region_ids[cell]])
                border.append("water" if chunk.water[cell] > 0 else world.blueprint.biomes[chunk.biome[cell]])
    mean = {name: sum(getattr(region, name) for region in near) / len(near) for name in THEME_FIELDS}
    around = {world.themes.get((cx + dx, cy + dy)) for dx, dy in AROUND}
    weights = {}
    for name in [name for name in themes if name not in around] or themes:
        climate = sum(abs(getattr(themes[name].region, key) - mean[key]) for key in THEME_FIELDS)
        fits = sum(biome in themes[name].beside for biome in border) / len(border)
        weights[name] = math.exp(-4.0 * climate) * (0.01 + fits**3)
    return g._rng(world.blueprint.seed, f"theme:{cx},{cy}").choices(list(weights), list(weights.values()))[0]


def _chunk_region(world: ChunkWorld, theme: g.RegionBlueprint, region_id: str, cx: int, cy: int) -> g.RegionBlueprint:
    x0, y0, x1, y1 = (round(value * CHUNK_UNITS, 3) for value in (cx, cy, cx + 1, cy + 1))
    used = {place.blueprint.name for place in world.places}

    def fresh(name: str) -> str:
        numbered = (f"{name} {number}" for number in itertools.count(2))
        options = itertools.chain([name], (f"{word} {name}" for word in RENAMES), numbered)
        return next(option for option in options if option not in used)

    return replace(
        theme,
        id=region_id,
        polygon=((x0, y0), (x1, y0), (x1, y1), (x0, y1)),
        label=((x0 + x1) / 2, y0 + CHUNK_UNITS * 0.15),
        place_names={role: tuple(map(fresh, names)) for role, names in theme.place_names.items()},
    )


def _window(world: ChunkWorld, cx: int, cy: int) -> _Window:
    n = world.cells
    size = n * ATLAS_CHUNKS
    count = size * size
    win = _Window(
        size=size,
        n=n,
        origin=(cx - 1, cy - 1),
        known=bytearray(count),
        elevation=[0.0] * count,
        water=[0.0] * count,
        biome=[0] * count,
        river=bytearray(count),
        moisture=[0.0] * count,
        temperature=[0.0] * count,
        region_ids=[""] * count,
    )
    for dx, dy in itertools.product(range(ATLAS_CHUNKS), repeat=2):
        chunk = world.chunks.get((win.origin[0] + dx, win.origin[1] + dy))
        if chunk is None:
            continue
        for y in range(n):
            start = (dy * n + y) * size + dx * n
            row = slice(y * n, (y + 1) * n)
            win.known[start : start + n] = b"\x01" * n
            win.elevation[start : start + n] = chunk.elevation[row]
            win.water[start : start + n] = chunk.water[row]
            win.biome[start : start + n] = chunk.biome[row]
            win.river[start : start + n] = chunk.river[row]
            win.moisture[start : start + n] = chunk.moisture[row]
            win.temperature[start : start + n] = chunk.temperature[row]
            win.region_ids[start : start + n] = chunk.region_ids[row]
    return win


def _seam(win: _Window) -> list[int]:
    """Existing cells that touch the new chunk."""
    n, size = win.n, win.size
    ring = [(k, y) for k in range(n, 2 * n) for y in (n - 1, 2 * n)]
    ring += [(x, k) for k in range(n, 2 * n) for x in (n - 1, 2 * n)]
    return [y * size + x for x, y in ring if win.known[y * size + x]]


def _blend_from_seam(
    win: _Window,
    seam: list[int],
    values: list[tuple[float, ...]],
    reach: float,
    noise: g.ValueNoise | None = None,
) -> dict[int, tuple[float, tuple[float, ...]]]:
    """Seam values spread into the new chunk, exact at the seam and fading out over `reach` cells.

    With `noise` the reach wanders, so land types meet in bays and tongues instead of along the grid.
    """
    n, size = win.n, win.size
    points = [(cell % size, cell // size, value) for cell, value in zip(seam, values, strict=True)]
    channels = range(len(values[0]))
    result = {}
    for y in range(n, 2 * n):
        for x in range(n, 2 * n):
            nearest = min((px - x) ** 2 + (py - y) ** 2 for px, py, _ in points)
            depth = math.sqrt(nearest)
            if noise:
                u, v = ((win.origin[0] * n + x) / n, (win.origin[1] * n + y) / n)
                depth = 1.0 + (depth - 1.0) * math.exp(4.0 * (noise.fbm(u * 3.5, v * 3.5, 3) - 0.5))
            if depth >= reach:
                continue
            total = 0.0
            sums = [0.0] * len(values[0])
            limit = nearest * 36.0  # further points weigh under half a percent each
            for px, py, value in points:
                square = (px - x) ** 2 + (py - y) ** 2
                if square > limit:
                    continue
                # Measured from near the shared border, so a seam cell dominates its direct neighbour.
                weight = (math.sqrt(square) - 0.7) ** -3
                total += weight
                for c in channels:
                    sums[c] += value[c] * weight
            fade = 1.0 - g._smoothstep(1.0, reach, depth)
            result[y * size + x] = (fade, tuple(value / total for value in sums))
    return result


def _shape_land(
    win: _Window, world: ChunkWorld, theme: Theme, blueprint: g.TerrainBlueprint
) -> dict[int, tuple[float, float]]:
    """Fill in new elevation and return each new cell's base (moisture, temperature)."""
    n, size = win.n, win.size
    noise = g.ValueNoise(world.blueprint.seed)
    scale = 192.0 / size
    ox, oy = win.origin[0] * n, win.origin[1] * n

    def raw(cell: int, params: tuple[float, ...]) -> float:
        sx, sy = (ox + cell % size) * scale, (oy + cell // size) * scale
        return g._raw_elevation(noise, sx, sy, *params[:3])

    seam = _seam(win)
    values = []
    for cell in seam:
        params = tuple(getattr(world.regions[win.region_ids[cell]], name) for name in THEME_FIELDS)
        values.append((*params, win.elevation[cell] - raw(cell, params)))
    blend = _blend_from_seam(win, seam, values, n * SEAM_BLEND, g.ValueNoise(world.blueprint.seed + ":border"))
    own = tuple(getattr(theme.region, name) for name in THEME_FIELDS)

    # Erode a padded block, so droplets also arrive from the neighbours' slopes.
    pad = max(4, n // 8)
    side = n + 2 * pad
    block = [0.0] * (side * side)
    own_share = [0.0] * (side * side)  # how far each cell follows the theme rather than a neighbour
    climate: dict[int, tuple[float, float]] = {}
    for by in range(side):
        for bx in range(side):
            x, y = n - pad + bx, n - pad + by
            cell = y * size + x
            if win.known[cell]:
                block[by * side + bx] = win.elevation[cell]
                continue
            fade, near = blend.get(cell, (0.0, (*own, 0.0)))
            params = tuple(a + (b - a) * fade for a, b in zip(own, near, strict=False))
            height = raw(cell, params) + near[5] * fade
            if theme.crater:
                height += _crater_offset(theme.crater, (x + 0.5) / size * 100.0 - 50.0, (y + 0.5) / size * 100.0 - 50.0)
            block[by * side + bx] = height
            own_share[by * side + bx] = 1.0 - fade
            if win.is_new(x, y):
                climate[cell] = (params[3], params[4])
    if theme.water_share:
        inside = [y * side + x for y in range(pad, pad + n) for x in range(pad, pad + n)]
        drop = _sinking([(block[i], own_share[i]) for i in inside], blueprint.sea_level - 0.02, theme.water_share)
        block = [height - drop * share for height, share in zip(block, own_share, strict=True)]
    # Land beyond the map does not exist yet. Extend the chunk's own edge into it, so erosion
    # does not pour over a cliff that is not there.
    for by in range(side):
        for bx in range(side):
            x, y = n - pad + bx, n - pad + by
            if not win.known[y * size + x] and not win.is_new(x, y):
                inner_x, inner_y = min(max(bx, pad), pad + n - 1), min(max(by, pad), pad + n - 1)
                block[by * side + bx] = block[inner_y * side + inner_x]
    block = [max(0.02, height) for height in block]
    g._hydraulic_erosion(block, replace(blueprint, width=side, height=side))

    def eroded(cell: int) -> float:
        return block[(cell // size - n + pad) * side + cell % size - n + pad]

    # Droplets moved soil across the seam; existing land keeps its height, so absorb the difference.
    drift = _blend_from_seam(win, seam, [(win.elevation[cell] - eroded(cell),) for cell in seam], n * 0.2)
    for cell in climate:
        fade, (offset,) = drift.get(cell, (0.0, (0.0,)))
        win.elevation[cell] = g._clamp(eroded(cell) + offset * fade, 0.02, 0.99)
    return climate


def _sinking(cells: list[tuple[float, float]], sea: float, wanted: float) -> float:
    """How far the theme's own land must drop for the wanted share of cells to flood."""
    depths = sorted(max(0.0, height - sea) / share if share > 0.05 else math.inf for height, share in cells)
    return min(0.35, depths[min(len(depths) - 1, int(len(depths) * wanted))])


def _crater_offset(crater: Crater, dx: float, dy: float) -> float:
    ratio = math.hypot(dx, dy) / crater.radius
    bowl = -crater.depth * (1.0 - ratio * ratio) if ratio < 1.0 else 0.0
    return bowl + 0.35 * crater.depth * math.exp(-(((ratio - 1.0) / 0.22) ** 2))


def _new_neighbors(win: _Window, cell: int, steps: tuple[Coord, ...] = AROUND) -> list[int]:
    x, y = cell % win.size, cell // win.size
    return [(y + dy) * win.size + x + dx for dx, dy in steps if win.is_new(x + dx, y + dy)]


def _flood(
    win: _Window, cells: list[int], outlets: dict[int, float], rim: dict[int, float], seed: str
) -> tuple[dict[int, float], dict[int, int], list[int]]:
    """Priority-flood from the outlets: spill level, downstream cell and outlet-first order."""
    elevation = win.elevation
    filled = {cell: max(elevation[cell], level) for cell, level in outlets.items()}
    downstream = dict.fromkeys(outlets, -1)
    heap = [(level, cell) for cell, level in filled.items()]
    heapq.heapify(heap)
    order = []
    while heap:
        level, cell = heapq.heappop(heap)
        order.append(cell)
        for near in _new_neighbors(win, cell):
            if near not in filled:
                filled[near] = max(elevation[near], level)
                downstream[near] = cell
                heapq.heappush(heap, (filled[near], near))
    if len(order) != len(cells):
        raise ValueError("Every cell of a chunk must drain somewhere")
    # Any cell flooded earlier leads to an outlet. Take the steepest, with a little noise so
    # that streams wander over flat ground instead of running in parallel lines.
    noise = g.ValueNoise(seed + ":meander")
    size = win.size
    bumps = {cell: 0.012 * noise.fbm(cell % size * 0.31, cell // size * 0.31, 2) for cell in cells}
    # Keep rivers off the seams: the far bank belongs to old land, which cannot be carved to match.
    reach = max(3, win.n // 8)
    ring, near_seam = list(rim), set(rim)
    for step in range(reach):
        for cell in ring:
            bumps[cell] += 0.25 * (1.0 - step / reach)
        ring = [near for cell in ring for near in _new_neighbors(win, cell, SIDES)]
        ring = [cell for cell in dict.fromkeys(ring) if cell not in near_seam]
        near_seam.update(ring)
    rank = {cell: position for position, cell in enumerate(order)}
    for cell in cells:
        if downstream[cell] >= 0:
            earlier = [near for near in _new_neighbors(win, cell) if rank[near] < rank[cell]]
            # The shore of open water drains into it, never past it.
            earlier = [near for near in earlier if win.water[near]] or earlier
            downstream[cell] = min(
                earlier,
                key=lambda near: (
                    (filled[near] + bumps[near] - filled[cell] - bumps[cell])
                    / (1.0 if abs(near - cell) in (1, size) else math.sqrt(2.0)),
                    near,
                ),
            )
    return filled, downstream, order


def _low_ground(win: _Window, cells: list[int]) -> list[int]:
    """A connected patch around the chunk's lowest cell, lowest neighbours first."""
    start = min(cells, key=lambda cell: (win.elevation[cell], cell))
    heap = [(win.elevation[start], start)]
    seen = {start}
    patch: list[int] = []
    while heap and len(patch) < max(4, len(cells) * BASIN_SHARE):
        _, cell = heapq.heappop(heap)
        patch.append(cell)
        for near in _new_neighbors(win, cell, SIDES):
            if near not in seen:
                seen.add(near)
                heapq.heappush(heap, (win.elevation[near], near))
    return patch


def _dig_basin(win: _Window, basin: list[int], sea: float, ceiling: float) -> dict[int, float]:
    """A lake with no way out: water only leaves it by drying up."""
    surface = min(ceiling, max(sea, sum(win.elevation[cell] for cell in basin) / len(basin)))
    for cell in basin:
        win.elevation[cell] = min(win.elevation[cell], surface - 0.02)
        win.water[cell] = surface
    for cell in basin:
        for near in _new_neighbors(win, cell):
            if not win.water[near]:
                win.elevation[near] = max(win.elevation[near], surface + 0.004)
    return dict.fromkeys(basin, surface)


def _run_water(
    win: _Window,
    world: ChunkWorld,
    theme: Theme,
    climate: dict[int, tuple[float, float]],
    blueprint: g.TerrainBlueprint,
) -> list[g.RiverLine]:
    """Drain the chunk: sea, lakes, and rivers that only ever run downhill.

    Water leaves through open map edges and into neighbouring water, never onto
    existing dry land, because the land there can no longer be carved.
    """
    n, size, sea = win.n, win.size, blueprint.sea_level
    elevation, water = win.elevation, win.water
    ox, oy = win.origin[0] * n, win.origin[1] * n
    cells = [y * size + x for y in range(n, 2 * n) for x in range(n, 2 * n)]

    outlets: dict[int, float] = {}
    into: dict[int, int] = {}  # outlet -> existing water cell it empties into
    dry_rim: dict[int, float] = {}
    for cell in cells:
        x, y = cell % size, cell // size
        for dx, dy in SIDES:
            if win.is_new(x + dx, y + dy):
                continue
            near = (y + dy) * size + x + dx
            if not win.known[near]:
                outlets.setdefault(cell, sea)
            elif water[near] > 0:
                outlets[cell] = min(water[near], outlets.get(cell, math.inf))
                into[cell] = near
            else:
                dry_rim[cell] = min(elevation[near], dry_rim.get(cell, math.inf))

    inflow: dict[int, tuple[int, float]] = {}  # existing river end -> (first new cell, flow)
    for (gx, gy), amount in list(world.exits.items()):
        source = (gy - oy) * size + gx - ox
        if not (0 <= gx - ox < size and 0 <= gy - oy < size):
            continue
        entries = _new_neighbors(win, source, SIDES)
        if entries:
            inflow[source] = (entries[0], amount)
            del world.exits[gx, gy]
    ceiling = min([*(elevation[source] for source in inflow), *dry_rim.values()], default=math.inf)
    if theme.crater:
        reach = theme.crater.radius * CRATER_LAKE_REACH * size / 100.0
        bowl = [cell for cell in cells if math.hypot(cell % size - size / 2, cell // size - size / 2) < reach]
        outlets.update(_dig_basin(win, bowl, sea, ceiling))
    elif not outlets:  # closed in by dry land on every side
        outlets = _dig_basin(win, _low_ground(win, cells), sea, ceiling)

    filled, downstream, order = _flood(win, cells, outlets, dry_rim, blueprint.seed)
    # Dry land sheds less water, so deserts grow few rivers of their own.
    flow = {cell: g._clamp(climate[cell][0] * 1.2, 0.15, 1.0) for cell in cells}
    for cell, amount in inflow.values():
        flow[cell] += amount
    for cell in reversed(order):
        if downstream[cell] >= 0:
            flow[downstream[cell]] += flow[cell]

    # Nothing upstream may sink below the water it finally drains into.
    floor: dict[int, float] = {}
    for cell in order:
        floor[cell] = floor[downstream[cell]] if downstream[cell] >= 0 else outlets[cell]
    lake_of, surfaces = _find_lakes(win, cells, filled, floor, dry_rim)
    threshold = max(8, int(size * size * g.RIVER_THRESHOLD_FRACTION))
    level: dict[int, float] = {}
    entry_level: dict[int, float] = {}
    for source, (cell, _) in inflow.items():
        entry_level[cell] = min(elevation[source], entry_level.get(cell, math.inf))
    settled = False
    while not settled:  # lowering a lake can only lower the water below it, so this ends
        settled = True
        level = dict(entry_level)
        for cell in reversed(order):
            carries = flow[cell] >= threshold or cell in entry_level
            lake = lake_of.get(cell)
            here = min(level.get(cell, math.inf), elevation[cell])
            if lake is not None:
                if level.get(cell, math.inf) < surfaces[lake] - 1e-9:
                    surfaces[lake] = level[cell]
                    settled = False
                here = surfaces[lake]
            elif not carries:
                continue
            here = max(here, floor[cell])
            level[cell] = here
            target = downstream[cell]
            if target >= 0:
                level[target] = min(level.get(target, math.inf), here)
        # A lake beside a deeper river bed would spill into it.
        for cell, lake in lake_of.items():
            if elevation[cell] < surfaces[lake] - g.WATER_EPS:
                beside = min((level[near] for near in _new_neighbors(win, cell) if near in level), default=math.inf)
                if beside < surfaces[lake] - 1e-9:
                    surfaces[lake] = beside
                    settled = False

    for cell in cells:
        lake = lake_of.get(cell)
        surface = surfaces[lake] if lake is not None else sea if filled[cell] <= sea + 1e-9 else 0.0
        if surface - elevation[cell] > g.WATER_EPS:
            water[cell] = max(water[cell], surface)
    for cell in cells:
        if flow[cell] >= threshold and not water[cell]:
            win.river[cell] = 1
            elevation[cell] = level[cell]  # cut through ridges, silt up hollows
        elif not water[cell]:
            elevation[cell] = max(elevation[cell], floor[cell] + 0.002)
    _soften_banks(win, cells)

    for cell in cells:
        if win.river[cell] and downstream[cell] < 0 and cell not in into:
            world.exits[ox + cell % size, oy + cell // size] = flow[cell]
    return _river_lines(win, world, order, downstream, flow, inflow, into, threshold)


def _find_lakes(
    win: _Window, cells: list[int], filled: dict[int, float], floor: dict[int, float], dry_rim: dict[int, float]
) -> tuple[dict[int, int], list[float]]:
    limit = max(16, int(len(cells) * LAKE_SHARE))
    smallest = max(4, int(win.size**2 * g.MIN_INLAND_LAKE_AREA_FRACTION))
    lake_of: dict[int, int] = {}
    surfaces: list[float] = []
    seen: set[int] = set()

    def flooded(cell: int) -> bool:
        return (
            not win.water[cell]
            and filled[cell] > floor[cell] + 1e-9
            and filled[cell] - win.elevation[cell] > g.WATER_EPS
        )

    for start in cells:
        if start in seen or not flooded(start):
            continue
        seen.add(start)
        lake = [start]
        for cell in lake:
            for near in _new_neighbors(win, cell, SIDES):
                if near not in seen and flooded(near):
                    seen.add(near)
                    lake.append(near)
        if len(lake) < smallest:
            continue
        surface = min(filled[start], *(dry_rim.get(cell, math.inf) for cell in lake))
        if len(lake) > limit:
            surface = min(surface, max(floor[start], sorted(win.elevation[cell] for cell in lake)[limit]))
        lake_of.update(dict.fromkeys(lake, len(surfaces)))
        surfaces.append(surface)
    return lake_of, surfaces


def _soften_banks(win: _Window, cells: list[int]) -> None:
    """Turn one-cell trenches into valleys, and keep every shore above its water."""
    elevation = win.elevation
    ring = [cell for cell in cells if win.river[cell]]
    done = set(ring)
    for rise in BANK_RISE:
        bank: dict[int, float] = {}
        for cell in ring:
            for near in _new_neighbors(win, cell):
                if near not in done and not win.water[near]:
                    bank[near] = min(bank.get(near, math.inf), elevation[cell] + rise)
        for cell, height in bank.items():
            elevation[cell] = min(elevation[cell], height)
        done.update(bank)
        ring = list(bank)
    for cell in cells:
        if win.water[cell]:
            for near in _new_neighbors(win, cell):
                if not win.water[near] and not win.river[near]:
                    elevation[near] = max(elevation[near], win.water[cell] + 0.002)


def _river_lines(
    win: _Window,
    world: ChunkWorld,
    order: list[int],
    downstream: dict[int, int],
    flow: dict[int, float],
    inflow: dict[int, tuple[int, float]],
    into: dict[int, int],
    threshold: int,
) -> list[g.RiverLine]:
    log_lo = math.log1p(threshold)
    log_span = max(1e-6, math.log1p(max(world.max_flow, threshold)) - log_lo)
    came_from: dict[int, int] = {}
    meeting: list[tuple[int, int]] = []  # at a corner, two rivers can enter through the same cell
    for source, (cell, _) in inflow.items():
        if came_from.setdefault(cell, source) != source:
            meeting.append((source, cell))
    fed = {downstream[cell] for cell in order if win.river[cell]}
    # Rivers that enter from outside come first, so they stay one line and others join them.
    heads = [cell for cell in reversed(order) if win.river[cell] and (cell in came_from or cell not in fed)]
    # A lake's outflow also starts a line, because the lake above it is not a river cell.
    heads.sort(key=lambda cell: (cell not in came_from, -flow[cell], cell))
    paths: list[tuple[list[int], float]] = []
    owner: dict[int, int] = {}  # river cell -> first cell of the line drawn through it
    for head in heads:
        path = [came_from[head]] if head in came_from else []
        cursor, peak = head, 0.0
        while cursor >= 0 and win.river[cursor] and cursor not in owner:
            path.append(cursor)
            owner[cursor] = path[0]
            peak = max(peak, flow[cursor])
            if downstream[cursor] < 0 and cursor in into:
                path.append(into[cursor])
            cursor = downstream[cursor]
        if cursor >= 0:
            path.append(cursor)
        paths.append((path, peak))

    # A river that left the old map right beside open water only needs its last step drawn.
    paths += [([source, cell], flow[cell]) for cell, source in came_from.items() if win.water[cell]]
    paths += [([source, cell], inflow[source][1]) for source, cell in meeting]
    joined = {path[-1] for path, _ in paths if len(path) >= g.MIN_RIVER_POINTS or path[0] in inflow}
    lines = []
    for path, peak in paths:
        # Skip stubs, but not one that a longer river runs into or out of the old map through.
        if (
            len(path) < g.MIN_RIVER_POINTS
            and path[0] not in inflow
            and joined.isdisjoint(cell for cell in path if owner.get(cell) == path[0])
        ):
            continue
        width = 0.13 + 0.5 * g._clamp((math.log1p(peak) - log_lo) / log_span, 0.0, 1.0)
        lines.append(g.RiverLine(tuple(_to_world(win, *_center(cell, win.size)) for cell in path), width))
    return lines


def _center(cell: int, size: int) -> g.Point:
    return ((cell % size + 0.5) / size * 100.0, (cell // size + 0.5) / size * 100.0)


def _to_world(win: _Window, x: float, y: float) -> g.Point:
    return (x + win.origin[0] * CHUNK_UNITS, y + win.origin[1] * CHUNK_UNITS)


def _paint_biomes(
    win: _Window, world: ChunkWorld, climate: dict[int, tuple[float, float]], blueprint: g.TerrainBlueprint
) -> None:
    n, size = win.n, win.size
    noise = g.ValueNoise(world.blueprint.seed + ":climate")
    ox, oy = win.origin[0] * n, win.origin[1] * n
    distance = _water_distance(win)
    rivers = g._spread_river_cells([float(value) for value in win.river], size, size)
    reach = max(2, int(n * WIND_REACH))

    def classify(cell: int, moisture: float, temperature: float) -> tuple[float, float, int]:
        x, y = cell % size, cell // size
        return g._classify_cell(
            noise,
            ox + x,
            oy + y,
            latitude=g._clamp((oy + y + 0.5) / size, -0.5, 1.5),
            elevation=win.elevation[cell],
            gradient=_slope(win, x, y),
            base_temperature=temperature,
            base_moisture=moisture,
            water_distance=distance[cell],
            river_proximity=rivers[cell],
            sea_level=blueprint.sea_level,
        )

    # Existing land keeps the climate it was painted with; carry the difference in and fade it out.
    seam = _seam(win)
    gaps = []
    for cell in seam:
        near = world.regions[win.region_ids[cell]]
        temperature, moisture, _ = classify(cell, near.moisture, near.temperature)
        gaps.append((win.moisture[cell] - moisture, win.temperature[cell] - temperature))
    border = g.ValueNoise(world.blueprint.seed + ":border")
    carried = _blend_from_seam(win, seam, gaps, n * SEAM_BLEND, border)

    for cell, (moisture, temperature) in climate.items():
        x, y = cell % size, cell // size
        fade, (wetter, warmer) = carried.get(cell, (0.0, (0.0, 0.0)))
        moisture += wetter * fade
        # Wind blows in from the west: slopes facing it catch rain, land behind ridges stays dry.
        upwind = [win.elevation[y * size + k] for k in range(x - reach, x) if win.known[y * size + k] or k >= n]
        if upwind:
            lift = win.elevation[cell] - sum(upwind) / len(upwind)
            shadow = max(upwind) - win.elevation[cell]
            inland = g._smoothstep(0.0, reach, x - n)
            moisture += inland * (g._clamp(lift * 0.8, 0.0, 0.1) - g._clamp((shadow - 0.08) * 0.9, 0.0, 0.16))
        painted = classify(cell, moisture, temperature + warmer * fade)
        win.temperature[cell], win.moisture[cell], win.biome[cell] = painted


def _water_distance(win: _Window) -> list[int]:
    wet = [cell for cell in range(win.size**2) if win.water[cell] > 0 or win.river[cell]]
    return g._distance_field(wet, win.size, win.size)


def _slope(win: _Window, x: int, y: int) -> float:
    """Slope that treats land not generated yet as level with this cell."""
    here = win.elevation[y * win.size + x]

    def at(px: int, py: int) -> float:
        cell = py * win.size + px
        return win.elevation[cell] if win.known[cell] or win.is_new(px, py) else here

    return math.hypot(at(x + 1, y) - at(x - 1, y), at(x, y + 1) - at(x, y - 1)) * win.size / 200.0


def _settle(
    win: _Window, world: ChunkWorld, region: g.RegionBlueprint, key: str, blueprint: g.TerrainBlueprint
) -> None:
    """Site places and roads with the atlas rules, then connect them to the existing network."""
    size = win.size
    dx, dy = _to_world(win, 0.0, 0.0)
    local = [
        replace(place, x=place.x - dx, y=place.y - dy)
        for place in world.places
        if 0 <= place.x - dx < 100 and 0 <= place.y - dy < 100
    ]
    primary = [0 if win.is_new(cell % size, cell // size) else 1 for cell in range(size * size)]
    # High peaks and land that does not exist yet are both closed to roads.
    blocked = bytearray(not win.known[cell] or win.elevation[cell] >= g.TUNNEL_LEVEL for cell in range(size * size))
    wet = [level > 0 for level in win.water]
    fields = g._build_population_fields(
        replace(blueprint, regions=(region, region)),
        win.elevation, wet, win.biome, primary, _water_distance(win), win.river, blocked, local,
    )  # fmt: skip
    settled = replace(blueprint, regions=(region,))
    placed, _ = g._populate_initial_places(settled, local, fields)
    roads, junctions = _connect(win, world, local, placed, blocked, wet, key)
    caches, _ = g._populate_caches(settled, local, placed, fields, roads)

    def shift(point: g.Point) -> g.Point:
        return (round(point[0] + dx, 3), round(point[1] + dy, 3))

    for place in (*placed, *caches):
        x, y = shift((place.x, place.y))
        world.places.append(replace(place, blueprint=replace(place.blueprint, x=x, y=y), x=x, y=y))
    world.junctions.extend((node, shift(point)) for node, point in junctions)
    world.roads.extend(
        replace(
            road,
            points=tuple(map(shift, road.points)),
            bridges=tuple(tuple(map(shift, span)) for span in road.bridges),
            tunnels=(),
        )
        for road in roads
    )


def _connect(
    win: _Window,
    world: ChunkWorld,
    local: list[g.GeneratedPlace],
    placed: list[g.GeneratedPlace],
    blocked: bytearray,
    wet: list[bool],
    key: str,
) -> tuple[list[g.RouteLine], list[tuple[str, g.Point]]]:
    size = win.size
    dx, dy = _to_world(win, 0.0, 0.0)
    ends = {node for road in world.roads for node in (road.from_id, road.to_id)}
    network = {place.blueprint.id: (place.x, place.y) for place in local if place.blueprint.id in ends}
    crossroads = {
        node: (x - dx, y - dy)
        for node, (x, y) in world.junctions
        if node in ends and 0 <= x - dx < 100 and 0 <= y - dy < 100
    }
    network.update(crossroads)
    crossing = bytearray(a or b for a, b in zip(wet, win.river, strict=True))
    paved = bytearray(size * size)
    for road in world.roads:
        for (ax, ay), (bx, by) in itertools.pairwise(road.points):
            steps = max(1, math.ceil(math.dist((ax, ay), (bx, by)) * size / 100.0))
            for k in range(steps + 1):
                x, y = ax + (bx - ax) * k / steps - dx, ay + (by - ay) * k / steps - dy
                if 0 <= x < 100 and 0 <= y < 100:
                    paved[g._cell_for_point(x, y, size, size)] = 1

    corridor = bytearray(size * size)
    waiting = {place.blueprint.id: place for place in placed}
    planned = []
    while waiting and network:
        _, place_id, target = min(
            (math.dist((place.x, place.y), point), place_id, node)
            for place_id, place in waiting.items()
            for node, point in network.items()
        )
        place = waiting.pop(place_id)
        role = place.blueprint.role
        road_class = "regional" if role == "major-town" else "trail" if role == "ruin" else "local"
        path = g._astar(
            cells_start=g._cell_for_point(place.x, place.y, size, size),
            cells_end=g._cell_for_point(*network[target], size, size),
            elevation=win.elevation,
            water_mask=crossing,
            tunnel_mask=blocked,
            width=size,
            height=size,
            rail=False,
            road_corridor=corridor,
            avoid_mask=paved,
            allow_tunnels=False,
            **g.ROAD_CLASS_ROUTING[road_class],
        )
        network[place_id] = (place.x, place.y)
        if path and len(path) > 1:
            g._mark_road_corridor(corridor, path)
            kind = "trail" if road_class == "trail" else "road"
            planned.append(g._RoutePath(place_id, target, tuple(path), kind, road_class))

    roads, junctions = g._road_graph_segments(planned, [*local, *placed], crossing, bytearray(size * size), size, size)
    existing = {g._cell_for_point(x, y, size, size): node for node, (x, y) in crossroads.items()}
    names = {node: existing.get(g._cell_for_point(*point, size, size)) for node, point in junctions}
    names = {node: found or f"{node}-{key}" for node, found in names.items()}
    roads = [
        replace(
            road,
            id=f"{road.id}-{key}",
            from_id=names.get(road.from_id, road.from_id),
            to_id=names.get(road.to_id, road.to_id),
        )
        for road in roads
    ]
    kept = set(existing.values())
    return roads, [(names[node], point) for node, point in junctions if names[node] not in kept]


def compose(world: ChunkWorld) -> dict[str, Any]:
    """One square grid holding every chunk. `void` marks cells nobody has generated yet."""
    xs, ys = zip(*world.chunks, strict=True)
    span = max(max(xs) - min(xs), max(ys) - min(ys)) + 1
    left, top = min(xs), min(ys)
    n = world.cells
    side = span * n
    elevation, water = [0.0] * side**2, [0.0] * side**2
    biome, void = bytearray(side**2), bytearray(b"\x01" * side**2)
    for (cx, cy), chunk in world.chunks.items():
        for y in range(n):
            start = ((cy - top) * n + y) * side + (cx - left) * n
            row = slice(y * n, (y + 1) * n)
            elevation[start : start + n] = chunk.elevation[row]
            water[start : start + n] = chunk.water[row]
            biome[start : start + n] = bytes(chunk.biome[row])
            void[start : start + n] = bytes(n)
    return {
        "size": span * CHUNK_UNITS,
        "cells": side,
        "origin": (left * CHUNK_UNITS, top * CHUNK_UNITS),
        "elevation": elevation,
        "water": water,
        "biome": biome,
        "void": void,
    }
