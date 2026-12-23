"""Blueprint-guided realistic terrain generation prototype.

Pure, deterministic, stdlib-only. Regions are pre-defined polygons whose blueprints
control the elevation envelope, mountain relief, moisture and temperature. The
generator builds a continuous height field, runs droplet hydraulic erosion, fills
depressions for lakes/sea, drains a D8 flow network into rivers, classifies climate
biomes, keeps place anchors on dry gentle ground, and routes generated roads/rails
over terrain cost.

This is the prototype for the redesign: it is not wired into the snapshot service,
map API or production generator yet.
"""

from __future__ import annotations

import hashlib
import heapq
import itertools
import json
import math
import operator
import random
from collections import deque
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

Point = tuple[float, float]

# Default prototype blueprint ships with the package.
PROTOTYPE_BLUEPRINT = Path(__file__).resolve().parent / "data" / "prototype.json"

WATER_EPS = 0.008
INLAND_LAKE_AREA_FRACTION = 0.006
MIN_INLAND_LAKE_AREA_FRACTION = 0.0003
RIVER_THRESHOLD_FRACTION = 0.0024
MIN_RIVER_POINTS = 6
TUNNEL_LEVEL = 0.70
RAIL_MAX_GRADE = 0.04
RAIL_GRADE_TOLERANCE = 1.05
ROAD_SWITCHBACK_GRADE = 0.015
ROAD_TOLERANCE = 0.9
ROAD_CLASSES = ("highway", "regional", "local", "trail")
ROAD_CLASS_PRIORITY = {"trail": 0, "local": 1, "regional": 2, "highway": 3}
ROAD_CLASS_ROUTING = {
    "highway": {"slope_factor": 2200.0, "water_factor": 12.0, "corridor_factor": 0.80},
    "regional": {"slope_factor": 1100.0, "water_factor": 18.0, "corridor_factor": 0.65},
    "local": {"slope_factor": 650.0, "water_factor": 30.0, "corridor_factor": 0.55},
    "trail": {"slope_factor": 300.0, "water_factor": 45.0, "corridor_factor": 0.75},
}


@dataclass(frozen=True)
class RegionBlueprint:
    id: str
    name: str
    subtitle: str
    lore: str
    polygon: tuple[Point, ...]
    label: Point
    base_height: float
    relief: float
    ridge: float
    moisture: float
    temperature: float
    quotas: dict[str, int] = field(default_factory=dict)
    place_names: dict[str, tuple[str, ...]] = field(default_factory=dict)


@dataclass(frozen=True)
class RoadCorridor:
    id: str
    road_class: str
    via: tuple[str, ...]
    required: bool = True


@dataclass(frozen=True)
class PlaceBlueprint:
    id: str
    name: str
    region_id: str
    x: float
    y: float
    category: str
    family: str
    icon: str
    status: str
    description: str
    home: bool = False
    raidable: bool = False
    collectible: dict[str, Any] | None = None
    role: str = ""


@dataclass(frozen=True)
class ErosionConfig:
    droplets_per_cell: float = 1.25
    steps: int = 26
    radius: int = 2
    inertia: float = 0.06
    capacity: float = 4.2
    erode_speed: float = 0.32
    deposit_speed: float = 0.28
    evaporate: float = 0.012
    gravity: float = 4.0


@dataclass(frozen=True)
class TerrainBlueprint:
    version: int
    seed: str
    title: str
    width: int
    height: int
    sea_level: float
    erosion: ErosionConfig
    biomes: tuple[str, ...]
    regions: tuple[RegionBlueprint, ...]
    places: tuple[PlaceBlueprint, ...]
    road_links: tuple[tuple[str, str], ...]
    rail_links: tuple[tuple[str, str], ...]
    road_corridors: tuple[RoadCorridor, ...] = ()


@dataclass(frozen=True)
class RiverLine:
    points: tuple[Point, ...]
    width: float


@dataclass(frozen=True)
class RouteLine:
    id: str
    kind: str
    from_id: str
    to_id: str
    points: tuple[Point, ...]
    length: float
    bridges: tuple[tuple[Point, ...], ...] = ()
    tunnels: tuple[tuple[Point, ...], ...] = ()
    road_class: str = "local"
    corridors: tuple[str, ...] = ()


@dataclass(frozen=True)
class GeneratedPlace:
    blueprint: PlaceBlueprint
    x: float
    y: float
    region_id: str
    elevation: float
    biome: str


@dataclass(frozen=True)
class RegionSummary:
    region_id: str
    mean_elevation: float
    biome_shares: dict[str, float]


@dataclass
class GeneratedTerrain:
    blueprint: TerrainBlueprint
    elevation: list[float]
    water_level: list[float]
    biome: list[int]
    rivers: list[RiverLine]
    roads: list[RouteLine]
    rails: list[RouteLine]
    places: list[GeneratedPlace]
    region_summaries: dict[str, RegionSummary]
    checksum: str
    placement_checksum: str = ""
    junctions: list[tuple[str, Point]] = field(default_factory=list)
    stats: dict[str, Any] = field(default_factory=dict)
    flow: list[float] = field(default_factory=list)
    region_index: list[int] = field(default_factory=list)
    temperature: list[float] = field(default_factory=list)
    moisture: list[float] = field(default_factory=list)


class ValueNoise:
    """2D lattice value noise with a seeded permutation table."""

    __slots__ = ("_perm", "_values")

    def __init__(self, seed: str) -> None:
        rng = _rng(seed, "noise")
        self._values = [rng.random() for _ in range(256)]
        perm = list(range(256))
        rng.shuffle(perm)
        self._perm = perm

    def sample(self, x: float, y: float) -> float:
        x0 = math.floor(x)
        y0 = math.floor(y)
        tx = x - x0
        ty = y - y0
        xi = x0 & 255
        yi = y0 & 255
        perm = self._perm
        values = self._values
        p00 = perm[xi]
        p10 = perm[(xi + 1) & 255]
        a = values[perm[(p00 + yi) & 255]]
        b = values[perm[(p10 + yi) & 255]]
        c = values[perm[(p00 + yi + 1) & 255]]
        d = values[perm[(p10 + yi + 1) & 255]]
        ux = tx * tx * (3.0 - 2.0 * tx)
        uy = ty * ty * (3.0 - 2.0 * ty)
        top = a + (b - a) * ux
        bottom = c + (d - c) * ux
        return top + (bottom - top) * uy

    def fbm(self, x: float, y: float, octaves: int, gain: float = 0.5) -> float:
        total = 0.0
        amplitude = 1.0
        frequency = 1.0
        norm = 0.0
        for octave in range(octaves):
            total += amplitude * self.sample(x * frequency + octave * 17.3, y * frequency - octave * 9.1)
            norm += amplitude
            amplitude *= gain
            frequency *= 2.0
        return total / norm

    def ridged(self, x: float, y: float, octaves: int, gain: float = 0.5) -> float:
        total = 0.0
        amplitude = 1.0
        frequency = 1.0
        norm = 0.0
        weight = 1.0
        for octave in range(octaves):
            signal = 1.0 - abs(2.0 * self.sample(x * frequency + octave * 23.7, y * frequency - octave * 13.3) - 1.0)
            signal = signal * signal * weight
            weight = min(1.0, max(0.0, signal * 2.2))
            total += signal * amplitude
            norm += amplitude
            amplitude *= gain
            frequency *= 2.0
        return total / norm


def _rng(seed: str, stream: str) -> random.Random:
    digest = hashlib.blake2b(f"{seed}:{stream}".encode(), digest_size=16).digest()
    return random.Random(int.from_bytes(digest, "big"))


def _smoothstep(lo: float, hi: float, value: float) -> float:
    if hi <= lo:
        return 1.0 if value >= hi else 0.0
    t = min(1.0, max(0.0, (value - lo) / (hi - lo)))
    return t * t * (3.0 - 2.0 * t)


def _clamp(value: float, lo: float, hi: float) -> float:
    return min(hi, max(lo, value))


def load_blueprint(path: Path | str = PROTOTYPE_BLUEPRINT) -> TerrainBlueprint:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    return parse_blueprint(data)


PLACE_ROLES = (
    "vault",
    "major-town",
    "minor-settlement",
    "industry",
    "signal",
    "ruin",
    "cache",
)
DEFAULT_ROLE_BY_CATEGORY = {
    "vaults": "vault",
    "settlements": "minor-settlement",
    "industry": "industry",
    "signals": "signal",
    "ruins": "ruin",
    "caches": "cache",
}
GENERATION_ROLE_ORDER = (
    "major-town",
    "vault",
    "minor-settlement",
    "industry",
    "signal",
    "ruin",
)
CONNECTOR_ROLE_ORDER = ("major-town", "minor-settlement", "industry", "signal", "vault")
GENERAL_MIN_SPACING = 3.0
VAULT_KINDS = ("abandoned", "neutral", "abandoned", "rival")
ROLE_RULES = {
    "major-town": {"peer_spacing": 20.0, "max_slope": 0.012},
    "vault": {"peer_spacing": 14.0, "max_slope": 0.03},
    "minor-settlement": {"peer_spacing": 7.0, "max_slope": 0.02},
    "industry": {"peer_spacing": 7.0, "max_slope": 0.02},
    "signal": {"peer_spacing": 15.0, "max_slope": 0.045},
    "ruin": {"peer_spacing": 5.0, "max_slope": 0.045},
    "cache": {"peer_spacing": 4.0, "max_slope": 0.045},
}
ROLE_BIOME_SCORES = {
    "major-town": (0.05, 0.1, 0.25, 0.45, 0.55, 1.0, 0.85, 0.35),
    "vault": (0.45, 0.95, 0.25, 0.2, 0.85, 0.5, 0.45, 0.3),
    "minor-settlement": (0.1, 0.25, 0.55, 0.75, 0.9, 1.0, 0.8, 0.4),
    "industry": (0.15, 0.95, 0.3, 0.5, 0.65, 0.55, 0.85, 0.85),
    "signal": (0.65, 0.95, 0.3, 0.4, 0.7, 0.55, 0.7, 0.8),
    "ruin": (0.45, 0.7, 0.55, 0.65, 0.6, 0.65, 0.8, 0.9),
    "cache": (0.55, 0.75, 0.5, 0.6, 0.65, 0.65, 0.75, 0.8),
}
ROLE_TEMPLATES: dict[str, dict[str, Any]] = {
    "major-town": {
        "category": "settlements",
        "family": "civil",
        "icons": ("mdi:home-city", "mdi:city", "mdi:castle"),
        "statuses": ("Town · trade hub", "Town · river market", "Town · fortified"),
        "descriptions": (
            "A walled trade town where caravan roads meet the old river crossing.",
            "A busy market town built around a pre-war bridge and grain stores.",
            "A fortified settlement guarding the best pass through the region.",
        ),
    },
    "minor-settlement": {
        "category": "settlements",
        "family": "civil",
        "icons": ("mdi:barn", "mdi:storefront", "mdi:cart-outline", "mdi:cabin-a-frame", "mdi:water-well"),
        "statuses": ("Farmstead · open", "Outpost · fortified", "Caravan stop · busy", "Fishing post · tidal"),
        "descriptions": (
            "A small cluster of shacks, fences and hard-won crops.",
            "A roadside stop with a pump, a few beds and a watchful gate.",
            "A weathered outpost eking a living from the nearby land.",
            "A quiet settlement of salvaged roofs and patched water tanks.",
        ),
    },
    "industry": {
        "category": "industry",
        "family": "industry",
        "icons": ("mdi:factory", "mdi:hammer-wrench", "mdi:pickaxe", "mdi:train", "mdi:truck"),
        "statuses": ("Industry · active", "Salvage yard · hazardous", "Mine works · quiet", "Freight depot · open"),
        "descriptions": (
            "A working works with smoking stacks, rusted tanks and a guarded yard.",
            "A salvage operation stripping pre-war machinery for anything useful.",
            "A mine and processing camp cut into the rock.",
            "A freight siding where rail cars are loaded with scrap and ore.",
        ),
    },
    "signal": {
        "category": "signals",
        "family": "knowledge",
        "icons": ("mdi:radio-tower", "mdi:transmission-tower", "mdi:radio"),
        "statuses": ("Signal · broadcasting", "Relay · silent", "Beacon · damaged"),
        "descriptions": (
            "A relay mast watching the valleys with a flickering beacon.",
            "A ridge station that still repeats old signals into the waste.",
            "A weather-beaten transmitter with a service shack and antenna farm.",
        ),
    },
    "ruin": {
        "category": "ruins",
        "family": "spectacle",
        "icons": (
            "mdi:map-marker-star",
            "mdi:tent",
            "mdi:church",
            "mdi:castle",
            "mdi:bridge",
            "mdi:skull",
            "mdi:image-filter-hdr",
            "mdi:road-variant",
        ),
        "statuses": ("Ruins · scavenged", "Landmark · unmapped", "Ruin · unstable", "Site · explored"),
        "descriptions": (
            "A collapsed pre-war structure slowly disappearing into the ground.",
            "A landmark visible for miles and picked over by passing scavengers.",
            "A weathered ruin with exposed foundations and a dangerous floor.",
            "An abandoned site where only concrete bones and scrap remain.",
        ),
    },
    "cache": {
        "category": "caches",
        "family": "spectacle",
        "icons": ("mdi:treasure-chest",),
        "statuses": ("Collectible cache",),
        "descriptions": ("A sealed pre-war survey cache hidden beside an old route.",),
    },
}
VAULT_TEMPLATES: dict[str, dict[str, Any]] = {
    "abandoned": {
        "family": "spectacle",
        "icon": "mdi:door-open",
        "status": "Vault · abandoned",
        "description": "A silent vault entrance left to the wasteland, its blast door stiff with rust.",
        "raidable": False,
    },
    "neutral": {
        "family": "knowledge",
        "icon": "mdi:shield-home",
        "status": "Vault · sealed",
        "description": "A sealed vault that trades cautiously through a fortified service hatch.",
        "raidable": False,
    },
    "rival": {
        "family": "threat",
        "icon": "mdi:cog",
        "status": "Raid inbound · 24 min",
        "description": "A rival vault whose raiders watch the surrounding valleys.",
        "raidable": True,
    },
}


def _default_place_role(category: str) -> str:
    return DEFAULT_ROLE_BY_CATEGORY.get(category, "ruin")


def parse_region(region: dict[str, Any]) -> RegionBlueprint:
    return RegionBlueprint(
        id=str(region["id"]),
        name=str(region["name"]),
        subtitle=str(region.get("subtitle", "")),
        lore=str(region.get("lore", "")),
        polygon=tuple((float(x), float(y)) for x, y in region["polygon"]),
        label=(float(region["label"][0]), float(region["label"][1])),
        base_height=float(region["base_height"]),
        relief=float(region["relief"]),
        ridge=float(region["ridge"]),
        moisture=float(region["moisture"]),
        temperature=float(region["temperature"]),
        quotas={str(role): int(count) for role, count in region.get("quotas", {}).items()},
        place_names={
            str(role): tuple(str(name) for name in pool) for role, pool in region.get("place_names", {}).items()
        },
    )


def parse_blueprint(data: dict[str, Any]) -> TerrainBlueprint:
    erosion_data = data.get("erosion", {})
    return TerrainBlueprint(
        version=int(data["version"]),
        seed=str(data["seed"]),
        title=str(data.get("title", "Blueprint atlas")),
        width=int(data["width"]),
        height=int(data["height"]),
        sea_level=float(data.get("sea_level", 0.3)),
        erosion=ErosionConfig(
            droplets_per_cell=float(erosion_data.get("droplets_per_cell", 1.25)),
            steps=int(erosion_data.get("steps", 26)),
            radius=int(erosion_data.get("radius", 2)),
            inertia=float(erosion_data.get("inertia", 0.06)),
            capacity=float(erosion_data.get("capacity", 4.2)),
            erode_speed=float(erosion_data.get("erode_speed", 0.32)),
            deposit_speed=float(erosion_data.get("deposit_speed", 0.28)),
            evaporate=float(erosion_data.get("evaporate", 0.012)),
            gravity=float(erosion_data.get("gravity", 4.0)),
        ),
        biomes=tuple(str(name) for name in data["biomes"]),
        regions=tuple(parse_region(region) for region in data["regions"]),
        places=tuple(
            PlaceBlueprint(
                id=str(place["id"]),
                name=str(place["name"]),
                region_id=str(place["region_id"]),
                x=float(place["x"]),
                y=float(place["y"]),
                category=str(place["category"]),
                family=str(place["family"]),
                icon=str(place["icon"]),
                status=str(place["status"]),
                description=str(place.get("description", "")),
                home=bool(place.get("home", False)),
                raidable=bool(place.get("raidable", False)),
                collectible=place.get("collectible"),
                role=str(place.get("role", "")) or _default_place_role(str(place["category"])),
            )
            for place in data["places"]
        ),
        road_links=tuple((str(a), str(b)) for a, b in data.get("road_links", [])),
        rail_links=tuple((str(a), str(b)) for a, b in data.get("rail_links", [])),
        road_corridors=tuple(
            RoadCorridor(
                id=str(corridor["id"]),
                road_class=str(corridor["road_class"]),
                via=tuple(str(place_id) for place_id in corridor["via"]),
                required=bool(corridor.get("required", True)),
            )
            for corridor in data.get("road_corridors", [])
        ),
    )


def _point_in_polygon(x: float, y: float, polygon: tuple[Point, ...]) -> bool:
    inside = False
    j = len(polygon) - 1
    for i in range(len(polygon)):
        xi, yi = polygon[i]
        xj, yj = polygon[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def _region_masks(blueprint: TerrainBlueprint) -> tuple[list[list[float]], list[int]]:
    width = blueprint.width
    height = blueprint.height
    count = width * height
    masks = [[0.0] * count for _ in blueprint.regions]
    primary = [0] * count
    regions = blueprint.regions
    for iy in range(height):
        y = (iy + 0.5) * 100.0 / height
        row = iy * width
        for ix in range(width):
            x = (ix + 0.5) * 100.0 / width
            found = -1
            for index, region in enumerate(regions):
                if _point_in_polygon(x, y, region.polygon):
                    found = index
                    break
            if found == -1:
                # Polygons in the catalog tile the square; a miss is a bad blueprint.
                raise ValueError(f"Region blueprints do not cover cell at ({x:.2f}, {y:.2f})")
            masks[found][row + ix] = 1.0
            primary[row + ix] = found
    return masks, primary


def _box_blur(grid: list[float], width: int, height: int, radius: int, passes: int) -> None:
    for _ in range(passes):
        temp = [0.0] * len(grid)
        for y in range(height):
            row = y * width
            prefix = [0.0] * (width + 1)
            acc = 0.0
            for x in range(width):
                acc += grid[row + x]
                prefix[x + 1] = acc
            for x in range(width):
                lo = max(0, x - radius)
                hi = min(width, x + radius + 1)
                temp[row + x] = (prefix[hi] - prefix[lo]) / (hi - lo)
        for x in range(width):
            prefix = [0.0] * (height + 1)
            acc = 0.0
            for y in range(height):
                acc += temp[y * width + x]
                prefix[y + 1] = acc
            for y in range(height):
                lo = max(0, y - radius)
                hi = min(height, y + radius + 1)
                grid[y * width + x] = (prefix[hi] - prefix[lo]) / (hi - lo)


def _blend_fields(blueprint: TerrainBlueprint, masks: list[list[float]], primary: list[int]) -> dict[str, list[float]]:
    width = blueprint.width
    height = blueprint.height
    count = width * height
    for mask in masks:
        _box_blur(mask, width, height, radius=max(2, width // 40), passes=2)
    names = ("base_height", "relief", "ridge", "moisture", "temperature")
    fields = {name: [0.0] * count for name in names}
    for index in range(count):
        total = 0.0
        for mask in masks:
            total += mask[index]
        if total <= 1e-9:
            region = blueprint.regions[primary[index]]
            for name in names:
                fields[name][index] = getattr(region, name)
            continue
        for region_index, region in enumerate(blueprint.regions):
            weight = masks[region_index][index]
            if weight <= 0.0:
                continue
            share = weight / total
            for name in names:
                fields[name][index] += getattr(region, name) * share
    return fields


def _raw_elevation(noise: ValueNoise, sx: float, sy: float, base: float, relief: float, ridge: float) -> float:
    """Uneroded height at a point of the 192-span reference space, which continues past the atlas."""
    wx = sx + 15.0 * (noise.fbm(sx * 0.014 + 13.1, sy * 0.014 + 2.2, 2) - 0.5)
    wy = sy + 15.0 * (noise.fbm(sx * 0.014 + 7.4, sy * 0.014 + 19.8, 2) - 0.5)
    macro = noise.fbm(wx * 0.012, wy * 0.012, 4)
    detail = noise.fbm(wx * 0.045, wy * 0.045, 3)
    # Bend mountain ridges with a slower warp so ranges read as folds, not noise.
    ridge_wx = wx + 28.0 * (noise.fbm(wx * 0.006 + 31.7, wy * 0.006 + 11.2, 2) - 0.5)
    ridge_wy = wy + 28.0 * (noise.fbm(wx * 0.006 + 7.3, wy * 0.006 + 23.9, 2) - 0.5)
    ridges = noise.ridged(ridge_wx * 0.021, ridge_wy * 0.021, 5)
    # Keep plains smooth; let broken detail concentrate on the ridges.
    detail_weight = 0.052 + ridge * 0.15
    value = base + relief * (macro - 0.5) * 1.9 + ridge * (ridges**1.5 - 0.36) * 1.35 + (detail - 0.5) * detail_weight
    return max(0.01, value)


def _base_height_field(blueprint: TerrainBlueprint) -> tuple[list[float], dict[str, list[float]], list[int]]:
    width = blueprint.width
    height = blueprint.height
    masks, primary = _region_masks(blueprint)
    fields = _blend_fields(blueprint, masks, primary)
    noise = ValueNoise(blueprint.seed)
    elevation = [0.0] * (width * height)
    # Noise is evaluated in a resolution-independent reference space (192 span), so a
    # finer grid adds detail rather than shifting the whole continent or its climate.
    reference = 192.0
    for iy in range(height):
        row = iy * width
        sy = iy * reference / height
        for ix in range(width):
            i = row + ix
            sx = ix * reference / width
            elevation[i] = _raw_elevation(
                noise, sx, sy, fields["base_height"][i], fields["relief"][i], fields["ridge"][i]
            )
    return elevation, fields, primary


def _place_cell(place: PlaceBlueprint, width: int, height: int) -> tuple[int, int]:
    ix = min(width - 1, max(0, int(place.x / 100.0 * width)))
    iy = min(height - 1, max(0, int(place.y / 100.0 * height)))
    return ix, iy


def _flatten_anchors(
    elevation: list[float], blueprint: TerrainBlueprint, *, radius: float = 4.0, core: float = 1.8
) -> None:
    width = blueprint.width
    height = blueprint.height
    sea = blueprint.sea_level
    for place in blueprint.places:
        cx, cy = _place_cell(place, width, height)
        center = cy * width + cx
        target = max(sea + 0.035, min(0.64, elevation[center]))
        reach = math.ceil(radius) + 1
        for oy in range(-reach, reach + 1):
            y = cy + oy
            if y < 0 or y >= height:
                continue
            for ox in range(-reach, reach + 1):
                x = cx + ox
                if x < 0 or x >= width:
                    continue
                distance = math.hypot(ox, oy)
                if distance > radius:
                    continue
                weight = 1.0 if distance <= core else 1.0 - _smoothstep(core, radius, distance)
                index = y * width + x
                elevation[index] = elevation[index] * (1.0 - weight) + target * weight


def _erosion_brush(radius: int) -> list[tuple[int, int, float]]:
    offsets: list[tuple[int, int, float]] = []
    total = 0.0
    for oy in range(-radius, radius + 1):
        for ox in range(-radius, radius + 1):
            distance = math.hypot(ox, oy)
            if distance > radius:
                continue
            weight = radius - distance
            if weight <= 0:
                continue
            offsets.append((ox, oy, weight))
            total += weight
    return [(ox, oy, weight / total) for ox, oy, weight in offsets]


def _hydraulic_erosion(elevation: list[float], blueprint: TerrainBlueprint) -> None:
    width = blueprint.width
    height = blueprint.height
    cfg = blueprint.erosion
    if cfg.droplets_per_cell <= 0 or cfg.steps <= 0:
        return
    rng = _rng(blueprint.seed, "erosion")
    brush = _erosion_brush(cfg.radius)
    droplet_count = max(1, int(width * height * cfg.droplets_per_cell))
    inertia = cfg.inertia
    capacity_factor = cfg.capacity
    erode_speed = cfg.erode_speed
    deposit_speed = cfg.deposit_speed
    evaporate = cfg.evaporate
    gravity = cfg.gravity
    h = elevation

    for _ in range(droplet_count):
        px = rng.uniform(1.0, width - 2.0)
        py = rng.uniform(1.0, height - 2.0)
        dir_x = 0.0
        dir_y = 0.0
        speed = 1.0
        water = 1.0
        sediment = 0.0
        for _step in range(cfg.steps):
            ix = int(px)
            iy = int(py)
            fx = px - ix
            fy = py - iy
            idx = iy * width + ix
            h00 = h[idx]
            h10 = h[idx + 1]
            h01 = h[idx + width]
            h11 = h[idx + width + 1]
            gx = (h10 - h00) * (1.0 - fy) + (h11 - h01) * fy
            gy = (h01 - h00) * (1.0 - fx) + (h11 - h10) * fx
            dir_x = dir_x * inertia - gx * (1.0 - inertia)
            dir_y = dir_y * inertia - gy * (1.0 - inertia)
            length = math.hypot(dir_x, dir_y)
            if length < 1e-12:
                angle = rng.random() * math.tau
                dir_x = math.cos(angle)
                dir_y = math.sin(angle)
            else:
                dir_x /= length
                dir_y /= length
            new_x = px + dir_x
            new_y = py + dir_y
            if new_x < 1.0 or new_x >= width - 2.0 or new_y < 1.0 or new_y >= height - 2.0:
                break
            nix = int(new_x)
            niy = int(new_y)
            nfx = new_x - nix
            nfy = new_y - niy
            nidx = niy * width + nix
            old_height = h00 * (1.0 - fx) * (1.0 - fy) + h10 * fx * (1.0 - fy) + h01 * (1.0 - fx) * fy + h11 * fx * fy
            new_height = (
                h[nidx] * (1.0 - nfx) * (1.0 - nfy)
                + h[nidx + 1] * nfx * (1.0 - nfy)
                + h[nidx + width] * (1.0 - nfx) * nfy
                + h[nidx + width + 1] * nfx * nfy
            )
            delta = new_height - old_height
            capacity = max(-delta * speed * water * capacity_factor, 0.0001)
            if sediment > capacity or delta > 0.0:
                deposit = min(delta, sediment) if delta > 0.0 else (sediment - capacity) * deposit_speed
                sediment -= deposit
                h[idx] += deposit * (1.0 - fx) * (1.0 - fy)
                h[idx + 1] += deposit * fx * (1.0 - fy)
                h[idx + width] += deposit * (1.0 - fx) * fy
                h[idx + width + 1] += deposit * fx * fy
            else:
                erode = min((capacity - sediment) * erode_speed, -delta)
                if erode > 0.0:
                    actual = 0.0
                    for ox, oy, weight in brush:
                        bx = ix + ox
                        by = iy + oy
                        if bx < 0 or bx >= width or by < 0 or by >= height:
                            continue
                        bi = by * width + bx
                        take = min(h[bi] - 0.02, erode * weight)
                        if take > 0.0:
                            h[bi] -= take
                            actual += take
                    sediment += actual
            speed = math.sqrt(max(0.0, speed * speed - delta * gravity))
            water *= 1.0 - evaporate
            px = new_x
            py = new_y

    for i, value in enumerate(h):
        h[i] = _clamp(value, 0.02, 0.99)


def _fill_depressions(
    elevation: list[float], width: int, height: int, sea_level: float, lakes: list[float] | None = None
) -> tuple[list[float], list[int]]:
    """Lowest level at which water leaves each cell for the map edge or a lake, and the cell it leaves through."""
    n = width * height
    filled = [math.inf] * n
    parent = [-1] * n
    heap: list[tuple[float, int]] = []
    for x in range(width):
        for y in (0, height - 1):
            i = y * width + x
            if math.isinf(filled[i]):
                level = max(elevation[i], sea_level)
                filled[i] = level
                heapq.heappush(heap, (level, i))
    for y in range(1, height - 1):
        for x in (0, width - 1):
            i = y * width + x
            if math.isinf(filled[i]):
                level = max(elevation[i], sea_level)
                filled[i] = level
                heapq.heappush(heap, (level, i))
    for i, level in enumerate(lakes or ()):
        if level > 0.0 and level < filled[i]:
            filled[i] = level
            heapq.heappush(heap, (level, i))
    while heap:
        level, i = heapq.heappop(heap)
        if level > filled[i]:
            continue
        ix = i % width
        iy = i // width
        for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (1, -1), (-1, 1), (1, 1)):
            nx = ix + dx
            ny = iy + dy
            if nx < 0 or nx >= width or ny < 0 or ny >= height:
                continue
            ni = ny * width + nx
            if not math.isinf(filled[ni]):
                continue
            nl = max(elevation[ni], level)
            filled[ni] = nl
            parent[ni] = i
            heapq.heappush(heap, (nl, ni))
    return filled, parent


def _limit_inland_lakes(
    elevation: list[float],
    filled: list[float],
    width: int,
    height: int,
    max_cells: int,
    min_cells: int,
) -> list[float]:
    """Keep border-connected sea intact; shrink oversized endorheic lakes.

    Priority-flood fills every closed basin to its spill saddle, which makes huge
    interior lakes that leave too little traversable ground. Large inland basins
    keep only their lowest, deepest portion as a smaller lake; border-connected
    sea is never shrunk.
    """
    n = width * height
    water_level = [filled[i] if filled[i] - elevation[i] > WATER_EPS else 0.0 for i in range(n)]
    wet = bytearray(1 if level > 0.0 else 0 for level in water_level)
    seen = bytearray(n)
    for start in range(n):
        if not wet[start] or seen[start]:
            continue
        stack = [start]
        seen[start] = 1
        cells: list[int] = []
        touches_edge = False
        while stack:
            cell = stack.pop()
            cells.append(cell)
            cx = cell % width
            cy = cell // width
            if cx == 0 or cx == width - 1 or cy == 0 or cy == height - 1:
                touches_edge = True
            for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                if nx < 0 or nx >= width or ny < 0 or ny >= height:
                    continue
                neighbor = ny * width + nx
                if wet[neighbor] and not seen[neighbor]:
                    seen[neighbor] = 1
                    stack.append(neighbor)
        if touches_edge:
            continue
        if len(cells) < min_cells:
            for cell in cells:
                water_level[cell] = 0.0
            continue
        if len(cells) <= max_cells:
            continue
        ordered = sorted(elevation[cell] for cell in cells)
        surface = ordered[max(0, min(max_cells - 1, len(ordered) - 1))]
        for cell in cells:
            if surface - elevation[cell] > WATER_EPS:
                water_level[cell] = surface
            else:
                water_level[cell] = 0.0
    return water_level


def _hydrology(
    elevation: list[float], blueprint: TerrainBlueprint
) -> tuple[list[float], list[RiverLine], list[int], list[float], bytearray]:
    width = blueprint.width
    height = blueprint.height
    n = width * height
    sea = blueprint.sea_level
    filled, _parent = _fill_depressions(elevation, width, height, sea)
    max_inland_cells = max(48, int(n * INLAND_LAKE_AREA_FRACTION))
    min_inland_cells = max(8, int(n * MIN_INLAND_LAKE_AREA_FRACTION))
    water_level = _limit_inland_lakes(elevation, filled, width, height, max_inland_cells, min_inland_cells)
    water_mask = [level > 0.0 for level in water_level]
    # Water crosses small dips at the level they spill over, so a river only ever ends in water or off the map.
    spill, outlet = _fill_depressions(elevation, width, height, 0.0, water_level)

    receiver = [-1] * n
    neighbors = ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (1, -1), (-1, 1), (1, 1))
    for iy in range(height):
        row = iy * width
        for ix in range(width):
            i = row + ix
            if water_mask[i]:
                continue
            best_level = spill[i]
            best = outlet[i]
            for dx, dy in neighbors:
                nx = ix + dx
                ny = iy + dy
                if nx < 0 or nx >= width or ny < 0 or ny >= height:
                    continue
                j = ny * width + nx
                if spill[j] < best_level - 1e-9:
                    best_level = spill[j]
                    best = j
            receiver[i] = best

    flow = [1] * n
    waiting = [0] * n
    for target in receiver:
        if target >= 0:
            waiting[target] += 1
    ready = [i for i in range(n) if not waiting[i]]
    while ready:
        i = ready.pop()
        target = receiver[i]
        if target >= 0:
            flow[target] += flow[i]
            waiting[target] -= 1
            if not waiting[target]:
                ready.append(target)

    river_threshold = max(8, int(n * RIVER_THRESHOLD_FRACTION))
    river_cells = bytearray(n)
    for i in range(n):
        if not water_mask[i] and flow[i] >= river_threshold:
            river_cells[i] = 1
            elevation[i] = spill[i]  # the bed silts up level across a dip
    # Complete the mask before finding heads: checking upstream while painting made
    # head detection depend on row-major scan order.
    river_heads: list[int] = []
    for iy in range(height):
        row = iy * width
        for ix in range(width):
            i = row + ix
            if not river_cells[i]:
                continue
            upstream_river = False
            for dx, dy in neighbors:
                nx = ix + dx
                ny = iy + dy
                if nx < 0 or nx >= width or ny < 0 or ny >= height:
                    continue
                j = ny * width + nx
                if river_cells[j] and receiver[j] == i:
                    upstream_river = True
                    break
            if not upstream_river:
                river_heads.append(i)
    river_heads.sort(key=lambda i: flow[i], reverse=True)
    max_flow = max((flow[i] for i in range(n) if river_cells[i]), default=river_threshold)
    log_lo = math.log1p(river_threshold)
    log_span = max(1e-6, math.log1p(max_flow) - log_lo)

    courses: list[tuple[list[int], int]] = []
    visited = bytearray(n)
    for head in river_heads:
        if visited[head]:
            continue
        path: list[int] = []
        peak = flow[head]
        cursor = head
        while cursor >= 0 and river_cells[cursor] and not visited[cursor]:
            visited[cursor] = 1
            path.append(cursor)
            peak = max(peak, flow[cursor])
            cursor = receiver[cursor]
        # Land the tributary on the trunk or water cell it drains into so confluences
        # stay visually connected instead of stopping one cell short.
        if cursor >= 0 and (river_cells[cursor] or water_mask[cursor]):
            path.append(cursor)
        courses.append((path, peak))

    rivers: list[RiverLine] = []
    joined = {path[-1] for path, _ in courses if len(path) >= MIN_RIVER_POINTS}
    for path, peak in courses:
        # Skip stubs, but not one that a longer river runs into.
        if len(path) < MIN_RIVER_POINTS and joined.isdisjoint(path[:-1]):
            continue
        points = tuple(
            (
                ((cell % width) + 0.5) / width * 100.0,
                ((cell // width) + 0.5) / height * 100.0,
            )
            for cell in path
        )
        width_value = 0.13 + 0.5 * _clamp((math.log1p(peak) - log_lo) / log_span, 0.0, 1.0)
        rivers.append(RiverLine(points=points, width=width_value))

    sources = deque(i for i in range(n) if water_mask[i] or river_cells[i])
    distance = [-1] * n
    for source in sources:
        distance[source] = 0
    while sources:
        i = sources.popleft()
        ix = i % width
        iy = i // width
        next_distance = distance[i] + 1
        for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            nx = ix + dx
            ny = iy + dy
            if nx < 0 or nx >= width or ny < 0 or ny >= height:
                continue
            ni = ny * width + nx
            if distance[ni] != -1:
                continue
            distance[ni] = next_distance
            sources.append(ni)

    return (
        water_level,
        rivers,
        [max(value, 0) for value in distance],
        [float(value) for value in flow],
        river_cells,
    )


@dataclass
class _PopulationFields:
    width: int
    height: int
    sea_level: float
    elevation: list[float]
    biome: list[int]
    primary: list[int]
    water_mask: list[bool]
    water_distance: list[int]
    river_cells: bytearray
    tunnel_mask: bytearray
    slope: list[float]
    prominence: list[float]
    rock_distance: list[int]
    variation: list[float]
    region_centroid: list[Point]
    region_radius: list[float]
    anchor_distance: list[int]
    cell_size: float
    route_distance: list[int] | None = None
    landmark_distance: list[int] | None = None


def _place_role(place: PlaceBlueprint) -> str:
    return place.role or _default_place_role(place.category)


def _is_inhabited(place: PlaceBlueprint) -> bool:
    role = _place_role(place)
    if role == "vault":
        return place.home or place.raidable or "abandoned" not in place.status.lower()
    return role in {"major-town", "minor-settlement", "industry", "signal"}


def _distance_field(sources: list[int], width: int, height: int) -> list[int]:
    n = width * height
    distance = [-1] * n
    queue: deque[int] = deque()
    for source in sources:
        if 0 <= source < n and distance[source] == -1:
            distance[source] = 0
            queue.append(source)
    while queue:
        i = queue.popleft()
        nd = distance[i] + 1
        x = i % width
        y = i // width
        for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            nx = x + dx
            ny = y + dy
            if nx < 0 or nx >= width or ny < 0 or ny >= height:
                continue
            ni = ny * width + nx
            if distance[ni] == -1:
                distance[ni] = nd
                queue.append(ni)
    far = max(width, height)
    return [far if value == -1 else value for value in distance]


def _route_distance_field(routes: list[RouteLine], width: int, height: int) -> list[int]:
    spacing = min(100.0 / width, 100.0 / height) * 0.5
    sources: set[int] = set()
    for route in routes:
        for a, b in itertools.pairwise(route.points):
            distance = math.hypot(b[0] - a[0], b[1] - a[1])
            steps = max(1, math.ceil(distance / max(spacing, 1e-6)))
            for step in range(steps + 1):
                t = step / steps
                x = a[0] + (b[0] - a[0]) * t
                y = a[1] + (b[1] - a[1]) * t
                sources.add(_cell_for_point(x, y, width, height))
    return _distance_field(sorted(sources), width, height)


def _place_distance_field(places: list[GeneratedPlace], width: int, height: int) -> list[int]:
    sources = sorted({_cell_for_point(place.x, place.y, width, height) for place in places})
    return _distance_field(sources, width, height)


def _build_population_fields(
    blueprint: TerrainBlueprint,
    elevation: list[float],
    water_mask: list[bool],
    biome: list[int],
    primary: list[int],
    water_distance: list[int],
    river_cells: bytearray,
    tunnel_mask: bytearray,
    initial_places: list[GeneratedPlace],
) -> _PopulationFields:
    width = blueprint.width
    height = blueprint.height
    n = width * height
    slope = [0.0] * n
    for iy in range(height):
        for ix in range(width):
            slope[iy * width + ix] = _slope_at(elevation, width, height, ix, iy)
    local_mean = list(elevation)
    _box_blur(local_mean, width, height, radius=max(2, width // 64), passes=1)
    prominence = [elevation[i] - local_mean[i] for i in range(n)]
    rock_sources = [i for i in range(n) if biome[i] == 1]
    rock_distance = _distance_field(rock_sources, width, height)
    noise = ValueNoise(blueprint.seed + ":places")
    variation = [0.0] * n
    for iy in range(height):
        for ix in range(width):
            variation[iy * width + ix] = noise.sample(ix * 0.23, iy * 0.23)
    sums = [[0.0, 0.0, 0] for _ in blueprint.regions]
    for i in range(n):
        entry = sums[primary[i]]
        entry[0] += (i % width + 0.5) / width * 100.0
        entry[1] += (i // width + 0.5) / height * 100.0
        entry[2] += 1
    centroids: list[Point] = []
    for x_sum, y_sum, count in sums:
        centroids.append((x_sum / max(1, count), y_sum / max(1, count)))
    radii = [0.0] * len(blueprint.regions)
    for i in range(n):
        region_index = primary[i]
        cx, cy = centroids[region_index]
        x = (i % width + 0.5) / width * 100.0
        y = (i // width + 0.5) / height * 100.0
        radii[region_index] = max(radii[region_index], math.hypot(x - cx, y - cy))
    anchor_sources = sorted({_cell_for_point(place.x, place.y, width, height) for place in initial_places})
    return _PopulationFields(
        width=width,
        height=height,
        sea_level=blueprint.sea_level,
        elevation=elevation,
        biome=biome,
        primary=primary,
        water_mask=water_mask,
        water_distance=water_distance,
        river_cells=river_cells,
        tunnel_mask=tunnel_mask,
        slope=slope,
        prominence=prominence,
        rock_distance=rock_distance,
        variation=variation,
        region_centroid=centroids,
        region_radius=radii,
        anchor_distance=_distance_field(anchor_sources, width, height),
        cell_size=50.0 * (1.0 / width + 1.0 / height),
    )


def _score_candidate(
    role: str,
    cell: int,
    region_index: int,
    fields: _PopulationFields,
) -> float | None:
    if (
        fields.water_mask[cell]
        or fields.river_cells[cell]
        or fields.tunnel_mask[cell]
        or fields.elevation[cell] <= fields.sea_level + WATER_EPS
    ):
        return None
    slope = fields.slope[cell]
    max_slope = ROLE_RULES[role]["max_slope"]
    if slope > max_slope:
        return None
    width = fields.width
    height = fields.height
    ix = cell % width
    iy = cell // width
    x = (ix + 0.5) / width * 100.0
    y = (iy + 0.5) / height * 100.0
    cell_size = fields.cell_size
    buildable = _clamp(1.0 - slope / max_slope, 0.0, 1.0)
    water_units = fields.water_distance[cell] * cell_size
    water_access = _clamp(1.0 - abs(water_units - 2.2) / 6.0, 0.0, 1.0)
    anchor_units = fields.anchor_distance[cell] * cell_size
    transport = _clamp(1.0 - anchor_units / 30.0, 0.0, 1.0)
    rock_units = fields.rock_distance[cell] * cell_size
    rock_access = _clamp(1.0 - rock_units / 9.0, 0.0, 1.0)
    prominence = _clamp(0.5 + fields.prominence[cell] / 0.12, 0.0, 1.0)
    isolation = _clamp(anchor_units / 18.0, 0.0, 1.0)
    biome_score = ROLE_BIOME_SCORES[role][fields.biome[cell] % len(ROLE_BIOME_SCORES[role])]
    variation = fields.variation[cell]
    cx, cy = fields.region_centroid[region_index]
    radius = max(fields.region_radius[region_index], 1e-6)
    centrality = _clamp(1.0 - math.hypot(x - cx, y - cy) / radius, 0.0, 1.0)
    if role == "major-town":
        return (
            0.30 * buildable
            + 0.25 * water_access
            + 0.20 * transport
            + 0.15 * centrality
            + 0.05 * biome_score
            + 0.05 * variation
        )
    if role == "minor-settlement":
        return (
            0.30 * buildable
            + 0.20 * water_access
            + 0.20 * transport
            + 0.15 * centrality
            + 0.10 * biome_score
            + 0.05 * variation
        )
    if role == "vault":
        hillside = _clamp(1.0 - abs(slope - 0.017) / 0.02, 0.0, 1.0)
        return (
            0.25 * buildable
            + 0.25 * isolation
            + 0.20 * biome_score
            + 0.15 * hillside
            + 0.10 * centrality
            + 0.05 * variation
        )
    if role == "industry":
        return (
            0.25 * buildable
            + 0.25 * rock_access
            + 0.20 * transport
            + 0.15 * biome_score
            + 0.10 * water_access
            + 0.05 * variation
        )
    if role == "signal":
        return (
            0.45 * prominence
            + 0.20 * buildable
            + 0.15 * biome_score
            + 0.10 * centrality
            + 0.05 * water_access
            + 0.05 * variation
        )
    if role == "ruin":
        return 0.25 * buildable + 0.20 * water_access + 0.20 * transport + 0.20 * biome_score + 0.15 * variation
    route_units = (fields.route_distance[cell] if fields.route_distance else 0) * cell_size
    if route_units < 0.5 or route_units > 14.0:
        return None
    landmark_units = (fields.landmark_distance[cell] if fields.landmark_distance else 0) * cell_size
    route_access = _clamp(1.0 - abs(route_units - 2.2) / 3.4, 0.0, 1.0)
    landmark = _clamp(1.0 - abs(landmark_units - 4.0) / 8.0, 0.0, 1.0)
    return 0.40 * route_access + 0.20 * landmark + 0.15 * prominence + 0.15 * biome_score + 0.10 * variation


def _role_candidates(
    role: str,
    region_index: int,
    fields: _PopulationFields,
) -> list[tuple[float, int, float, float]]:
    stride = 1 if min(fields.width, fields.height) <= 128 else 2
    candidates: list[tuple[float, int, float, float]] = []
    for iy in range(0, fields.height, stride):
        row = iy * fields.width
        for ix in range(0, fields.width, stride):
            cell = row + ix
            if fields.primary[cell] != region_index:
                continue
            score = _score_candidate(role, cell, region_index, fields)
            if score is None:
                continue
            x = (ix + 0.5) / fields.width * 100.0
            y = (iy + 0.5) / fields.height * 100.0
            candidates.append((score, cell, x, y))
    candidates.sort(key=lambda item: (-item[0], item[1]))
    return candidates


def _placement_allowed(
    role: str,
    x: float,
    y: float,
    placed: list[GeneratedPlace],
    relaxed: bool,
) -> bool:
    factor = 0.65 if relaxed else 1.0
    min_general = 2.2 if relaxed else GENERAL_MIN_SPACING
    peer = ROLE_RULES[role]["peer_spacing"] * factor
    for place in placed:
        other_role = _place_role(place.blueprint)
        distance = math.hypot(x - place.x, y - place.y)
        if distance < min_general:
            return False
        if other_role == role and distance < peer:
            return False
        if role == "vault" and other_role in ("major-town", "minor-settlement"):
            required = (6.0 if other_role == "major-town" else 4.0) * factor
            if distance < required:
                return False
        if other_role == "vault" and role in ("major-town", "minor-settlement"):
            required = (6.0 if role == "major-town" else 4.0) * factor
            if distance < required:
                return False
    return True


def _generated_place(
    region: RegionBlueprint,
    region_index: int,
    role: str,
    name: str,
    x: float,
    y: float,
    slot: int,
    vault_kind: str | None = None,
) -> PlaceBlueprint:
    place_id = f"{region.id}-{role}-{slot + 1:02d}"
    if role == "vault":
        template = VAULT_TEMPLATES[vault_kind or "abandoned"]
        return PlaceBlueprint(
            id=place_id,
            name=name,
            region_id=region.id,
            x=round(x, 3),
            y=round(y, 3),
            category="vaults",
            family=template["family"],
            icon=template["icon"],
            status=template["status"],
            description=template["description"],
            raidable=template["raidable"],
            role=role,
        )
    meta = ROLE_TEMPLATES[role]
    variant = (region_index + slot) % len(meta["icons"])
    return PlaceBlueprint(
        id=place_id,
        name=name,
        region_id=region.id,
        x=round(x, 3),
        y=round(y, 3),
        category=meta["category"],
        family=meta["family"],
        icon=meta["icons"][variant % len(meta["icons"])],
        status=meta["statuses"][variant % len(meta["statuses"])],
        description=meta["descriptions"][variant % len(meta["descriptions"])],
        role=role,
    )


def _name_for_slot(region: RegionBlueprint, role: str, slot: int) -> str:
    pool = region.place_names.get(role, ())
    if pool:
        return pool[slot % len(pool)]
    label = role.replace("-", " ").title()
    return f"{region.name} {label} {slot + 1}"


def _populate_initial_places(
    blueprint: TerrainBlueprint,
    existing_places: list[GeneratedPlace],
    fields: _PopulationFields,
) -> tuple[list[GeneratedPlace], int]:
    placed = list(existing_places)
    generated: list[GeneratedPlace] = []
    relaxed_count = 0
    for role in GENERATION_ROLE_ORDER:
        for region_index, region in enumerate(blueprint.regions):
            quota = region.quotas.get(role, 0)
            existing_count = sum(
                1 for place in existing_places if place.region_id == region.id and _place_role(place.blueprint) == role
            )
            needed = max(0, quota - existing_count)
            if needed <= 0:
                continue
            candidates = _role_candidates(role, region_index, fields)
            used: set[int] = set()
            chosen = 0
            for relaxed in (False, True):
                if chosen >= needed:
                    break
                for index, (_score, cell, x, y) in enumerate(candidates):
                    if index in used:
                        continue
                    if not _placement_allowed(role, x, y, placed, relaxed):
                        continue
                    used.add(index)
                    slot = sum(
                        1
                        for place in generated
                        if place.region_id == region.id and _place_role(place.blueprint) == role
                    )
                    vault_kind = None
                    if role == "vault":
                        vault_index = sum(1 for place in generated if _place_role(place.blueprint) == "vault")
                        vault_kind = VAULT_KINDS[vault_index % len(VAULT_KINDS)]
                    name = _name_for_slot(region, role, slot)
                    place = _generated_place(region, region_index, role, name, x, y, slot, vault_kind)
                    generated_place = GeneratedPlace(
                        blueprint=place,
                        x=place.x,
                        y=place.y,
                        region_id=region.id,
                        elevation=fields.elevation[cell],
                        biome=blueprint.biomes[fields.biome[cell]],
                    )
                    placed.append(generated_place)
                    generated.append(generated_place)
                    chosen += 1
                    if relaxed:
                        relaxed_count += 1
                    if chosen >= needed:
                        break
    return generated, relaxed_count


def _populate_caches(
    blueprint: TerrainBlueprint,
    authored_places: list[GeneratedPlace],
    generated_initial: list[GeneratedPlace],
    fields: _PopulationFields,
    routes: list[RouteLine],
) -> tuple[list[GeneratedPlace], int]:
    fields.route_distance = _route_distance_field(routes, fields.width, fields.height)
    fields.landmark_distance = _place_distance_field(
        [*authored_places, *generated_initial], fields.width, fields.height
    )
    placed = [*authored_places, *generated_initial]
    generated: list[GeneratedPlace] = []
    relaxed_count = 0
    for region_index, region in enumerate(blueprint.regions):
        quota = region.quotas.get("cache", 0)
        existing_count = sum(
            1 for place in authored_places if place.region_id == region.id and _place_role(place.blueprint) == "cache"
        )
        needed = max(0, quota - existing_count)
        if needed <= 0:
            continue
        candidates = _role_candidates("cache", region_index, fields)
        used: set[int] = set()
        chosen = 0
        for relaxed in (False, True):
            if chosen >= needed:
                break
            for index, (_score, cell, x, y) in enumerate(candidates):
                if index in used:
                    continue
                if not _placement_allowed("cache", x, y, placed, relaxed):
                    continue
                used.add(index)
                slot = sum(1 for place in generated if place.region_id == region.id)
                name = _name_for_slot(region, "cache", slot)
                place = _generated_place(region, region_index, "cache", name, x, y, slot)
                generated_place = GeneratedPlace(
                    blueprint=place,
                    x=place.x,
                    y=place.y,
                    region_id=region.id,
                    elevation=fields.elevation[cell],
                    biome=blueprint.biomes[fields.biome[cell]],
                )
                placed.append(generated_place)
                generated.append(generated_place)
                chosen += 1
                if relaxed:
                    relaxed_count += 1
                if chosen >= needed:
                    break
    return generated, relaxed_count


@dataclass(frozen=True)
class _RoutePath:
    from_id: str
    to_id: str
    cells: tuple[int, ...]
    kind: str = "road"
    road_class: str = "local"
    corridors: tuple[str, ...] = ()


@dataclass
class _RoadIntent:
    from_id: str
    to_id: str
    road_class: str
    corridors: set[str] = field(default_factory=set)
    required: list[tuple[str, str, str]] = field(default_factory=list)


def _best_road_class(left: str, right: str) -> str:
    return left if ROAD_CLASS_PRIORITY.get(left, 0) >= ROAD_CLASS_PRIORITY.get(right, 0) else right


def _legacy_road_class(
    by_id: dict[str, GeneratedPlace],
    start_id: str,
    end_id: str,
) -> str:
    start = by_id.get(start_id)
    end = by_id.get(end_id)
    if start is None or end is None:
        return "local"
    start_role = _place_role(start.blueprint)
    end_role = _place_role(end.blueprint)
    if "vault" in (start_role, end_role) or "cache" in (start_role, end_role):
        return "local"
    if "ruin" in (start_role, end_role):
        other = end_role if start_role == "ruin" else start_role
        return "regional" if other in ("major-town", "minor-settlement", "industry", "signal") else "local"
    return "regional"


def _mark_road_corridor(corridor: bytearray, cells: tuple[int, ...] | list[int]) -> None:
    for cell in cells:
        corridor[cell] = 1


def _cell_path_length(cells: tuple[int, ...] | list[int], width: int, height: int) -> float:
    total = 0.0
    for a, b in itertools.pairwise(cells):
        dx = ((b % width) - (a % width)) * 100.0 / width
        dy = ((b // width) - (a // width)) * 100.0 / height
        total += math.hypot(dx, dy)
    return total


def _unordered_pair(left: str, right: str) -> tuple[str, str]:
    return (left, right) if left <= right else (right, left)


def _cell_path_cost(
    cells: tuple[int, ...] | list[int],
    elevation: list[float],
    crossing_mask: bytearray | list[bool],
    tunnel_mask: bytearray,
    width: int,
    *,
    slope_factor: float = 900.0,
    water_factor: float = 13.0,
) -> float:
    total = 0.0
    for a, b in itertools.pairwise(cells):
        dx = (b % width) - (a % width)
        dy = (b // width) - (a // width)
        step = 1.41421356237 if dx != 0 and dy != 0 else 1.0
        dh = abs(elevation[b] - elevation[a])
        if tunnel_mask[b]:
            total += step * 1.26
        else:
            water_cost = water_factor if crossing_mask[b] else 0.0
            total += step * (1.0 + slope_factor * dh * dh + water_cost)
    return total


def _shortest_path_in_links(
    links: list[_RoutePath],
    start_id: str,
    target_id: str,
    width: int,
    height: int,
) -> float | None:
    if start_id == target_id:
        return 0.0
    adjacency: dict[str, list[tuple[str, float]]] = {}
    for link in links:
        weight = _cell_path_length(link.cells, width, height)
        adjacency.setdefault(link.from_id, []).append((link.to_id, weight))
        adjacency.setdefault(link.to_id, []).append((link.from_id, weight))
    distances: dict[str, float] = {start_id: 0.0}
    heap: list[tuple[float, str]] = [(0.0, start_id)]
    while heap:
        distance, node = heapq.heappop(heap)
        if distance > distances.get(node, math.inf):
            continue
        if node == target_id:
            return distance
        for neighbor, weight in adjacency.get(node, ()):
            candidate = distance + weight
            if candidate < distances.get(neighbor, math.inf):
                distances[neighbor] = candidate
                heapq.heappush(heap, (candidate, neighbor))
    return None


def _plan_road_network(
    blueprint: TerrainBlueprint,
    places: list[GeneratedPlace],
    authored_places: list[GeneratedPlace],
    generated_initial: list[GeneratedPlace],
    elevation: list[float],
    crossing_mask: bytearray | list[bool],
    tunnel_mask: bytearray,
) -> tuple[list[_RoutePath], dict[str, Any]]:
    width = blueprint.width
    height = blueprint.height
    n = width * height
    by_id = {place.blueprint.id: place for place in places}
    corridor = bytearray(n)
    planned: list[_RoutePath] = []
    planned_index: dict[tuple[str, str], int] = {}
    corridor_pair_set: set[tuple[str, str]] = set()

    avoid_home = bytearray(n)
    home_place = by_id.get("home")
    if home_place is not None:
        home_cx = int(home_place.x / 100.0 * width)
        home_cy = int(home_place.y / 100.0 * height)
        rx = max(2, int(2.4 * width / 100.0))
        ry = max(2, int(2.4 * height / 100.0))
        for oy in range(-ry, ry + 1):
            py = home_cy + oy
            if py < 0 or py >= height:
                continue
            for ox in range(-rx, rx + 1):
                px = home_cx + ox
                if px < 0 or px >= width:
                    continue
                if (ox * ox) / (rx * rx) + (oy * oy) / (ry * ry) <= 1.0:
                    avoid_home[py * width + px] = 1

    def plan(
        start_id: str,
        end_id: str,
        *,
        road_class: str = "regional",
        kind: str = "road",
        corridor_ids: tuple[str, ...] = (),
    ) -> _RoutePath | None:
        start = by_id.get(start_id)
        end = by_id.get(end_id)
        if start is None or end is None or start_id == end_id:
            return None
        params = ROAD_CLASS_ROUTING.get(road_class, ROAD_CLASS_ROUTING["regional"])
        use_avoid = home_place is not None and start_id != "home" and end_id != "home"
        cells = _astar(
            cells_start=_cell_for_point(start.x, start.y, width, height),
            cells_end=_cell_for_point(end.x, end.y, width, height),
            elevation=elevation,
            water_mask=crossing_mask,
            tunnel_mask=tunnel_mask,
            width=width,
            height=height,
            rail=False,
            road_corridor=corridor,
            slope_factor=params["slope_factor"],
            water_factor=params["water_factor"],
            corridor_factor=params["corridor_factor"],
            avoid_mask=avoid_home if use_avoid else None,
            allow_tunnels=road_class != "trail",
        )
        if cells is None:
            return None
        return _RoutePath(start_id, end_id, tuple(cells), kind, road_class, corridor_ids)

    def add(
        path: _RoutePath,
        *,
        road_class: str | None = None,
        corridor_ids: tuple[str, ...] = (),
    ) -> tuple[_RoutePath, bool]:
        pair = _unordered_pair(path.from_id, path.to_id)
        index = planned_index.get(pair)
        if index is not None:
            existing = planned[index]
            merged_class = _best_road_class(existing.road_class, road_class or path.road_class)
            corridors = set(existing.corridors) | set(path.corridors) | set(corridor_ids)
            merged_corridors = tuple(sorted(corridors))
            if merged_class != existing.road_class or merged_corridors != existing.corridors:
                updated = _RoutePath(
                    existing.from_id,
                    existing.to_id,
                    existing.cells,
                    existing.kind,
                    merged_class,
                    merged_corridors,
                )
                planned[index] = updated
                _mark_road_corridor(corridor, updated.cells)
                return updated, False
            return existing, False
        merged_corridors = tuple(sorted(set(path.corridors) | set(corridor_ids)))
        new_path = (
            path
            if merged_corridors == path.corridors
            else _RoutePath(
                path.from_id,
                path.to_id,
                path.cells,
                path.kind,
                path.road_class,
                merged_corridors,
            )
        )
        planned.append(new_path)
        planned_index[pair] = len(planned) - 1
        _mark_road_corridor(corridor, new_path.cells)
        return new_path, True

    # Resolve all fixed road intents (authored + named corridors) before A* so a
    # duplicate endpoint pair is planned once with the strongest class/corridor set.
    intents: dict[tuple[str, str], _RoadIntent] = {}

    def queue_intent(
        start_id: str,
        end_id: str,
        road_class: str,
        corridor_id: str | None = None,
        required: tuple[str, str, str] | None = None,
    ) -> None:
        pair = _unordered_pair(start_id, end_id)
        intent = intents.get(pair)
        if intent is None:
            intent = _RoadIntent(start_id, end_id, road_class)
            intents[pair] = intent
        elif ROAD_CLASS_PRIORITY.get(road_class, 0) > ROAD_CLASS_PRIORITY.get(intent.road_class, 0):
            intent.from_id = start_id
            intent.to_id = end_id
            intent.road_class = road_class
        if corridor_id:
            intent.corridors.add(corridor_id)
        if required is not None:
            intent.required.append(required)

    for start_id, end_id in blueprint.road_links:
        legacy_class = _legacy_road_class(by_id, start_id, end_id)
        queue_intent(start_id, end_id, legacy_class)
    for spec in blueprint.road_corridors:
        for start_id, end_id in itertools.pairwise(spec.via):
            queue_intent(
                start_id,
                end_id,
                spec.road_class,
                corridor_id=spec.id,
                required=(spec.id, start_id, end_id) if spec.required else None,
            )

    for pair, intent in intents.items():
        path = plan(
            intent.from_id,
            intent.to_id,
            road_class=intent.road_class,
            corridor_ids=tuple(sorted(intent.corridors)),
        )
        if path is None:
            if intent.required:
                corridor_id, start_id, end_id = intent.required[0]
                raise ValueError(f"Required corridor {corridor_id} could not route {start_id} -> {end_id}")
            continue
        add(path, road_class=intent.road_class, corridor_ids=tuple(sorted(intent.corridors)))
        if intent.corridors:
            corridor_pair_set.add(pair)
    authored_count = len(blueprint.road_links)

    major_towns = [
        place for place in places if _place_role(place.blueprint) == "major-town" and _is_inhabited(place.blueprint)
    ]
    major_ids = [place.blueprint.id for place in major_towns]
    major_id_set = set(major_ids)
    parent: dict[str, str] = {}

    def find(node: str) -> str:
        parent.setdefault(node, node)
        while parent[node] != node:
            parent[node] = parent[parent[node]]
            node = parent[node]
        return node

    def union(left: str, right: str) -> bool:
        root_left = find(left)
        root_right = find(right)
        if root_left == root_right:
            return False
        parent[root_right] = root_left
        return True

    for path in planned:
        if path.from_id in major_id_set and path.to_id in major_id_set:
            union(path.from_id, path.to_id)

    pair_candidates: list[tuple[float, _RoutePath]] = []
    for left_index, left in enumerate(major_towns):
        for right in major_towns[left_index + 1 :]:
            pair = _unordered_pair(left.blueprint.id, right.blueprint.id)
            if pair in planned_index:
                continue
            path = plan(left.blueprint.id, right.blueprint.id, road_class="highway")
            if path is None:
                continue
            params = ROAD_CLASS_ROUTING["highway"]
            cost = _cell_path_cost(
                path.cells,
                elevation,
                crossing_mask,
                tunnel_mask,
                width,
                slope_factor=params["slope_factor"],
                water_factor=params["water_factor"],
            )
            pair_candidates.append((cost, path))
    pair_candidates.sort(key=lambda item: (item[0], item[1].from_id, item[1].to_id))
    backbone_paths: list[_RoutePath] = []
    loop_paths: list[_RoutePath] = []
    loop_pairs: list[str] = []
    for _cost, path in pair_candidates:
        if union(path.from_id, path.to_id):
            backbone_paths.append(path)
        else:
            loop_paths.append(path)
            loop_pairs.append(f"{path.from_id}->{path.to_id}")
    for path in backbone_paths:
        add(path)
    for path in loop_paths:
        add(path)

    authored_hubs = [place for place in authored_places if _place_role(place.blueprint) == "minor-settlement"]
    for hub in authored_hubs:
        candidates: list[tuple[float, _RoutePath]] = []
        for town in major_towns:
            path = plan(hub.blueprint.id, town.blueprint.id, road_class="regional")
            if path is None:
                continue
            path_length = _cell_path_length(path.cells, width, height)
            candidates.append((path_length, path))
        if not candidates:
            continue
        candidates.sort(key=lambda item: (item[0], item[1].to_id))
        best_length, best_path = candidates[0]
        current = _shortest_path_in_links(planned, hub.blueprint.id, best_path.to_id, width, height)
        if current is not None and best_length >= current * 0.85:
            continue
        add(best_path, road_class="regional")
        loop_paths.append(best_path)
        loop_pairs.append(f"{hub.blueprint.id}->{best_path.to_id}")

    connected: set[str] = set()
    for path in planned:
        connected.update((path.from_id, path.to_id))
    for start_id, end_id in blueprint.road_links:
        connected.update((start_id, end_id))

    role_weights = {
        "major-town": 0.75,
        "minor-settlement": 1.0,
        "industry": 1.1,
        "signal": 1.25,
        "vault": 1.35,
    }
    connector_count = 0
    for role in ("minor-settlement", "industry", "signal", "vault"):
        connector_class = "regional" if role == "industry" else "local"
        params = ROAD_CLASS_ROUTING[connector_class]
        for place in generated_initial:
            if _place_role(place.blueprint) != role or not _is_inhabited(place.blueprint):
                continue
            if place.blueprint.id in connected:
                continue
            hubs = [
                other
                for other in places
                if other.blueprint.id in connected
                and other.blueprint.id != place.blueprint.id
                and _is_inhabited(other.blueprint)
            ]
            if not hubs:
                hubs = [
                    other
                    for other in places
                    if other.blueprint.id in connected and other.blueprint.id != place.blueprint.id
                ]
            if not hubs:
                continue
            hubs.sort(
                key=lambda other: (
                    math.hypot(other.x - place.x, other.y - place.y)
                    * role_weights.get(_place_role(other.blueprint), 1.2),
                    other.blueprint.id,
                )
            )
            options: list[tuple[float, float, str, _RoutePath, str]] = []
            for hub in hubs[:2]:
                hub_role = _place_role(hub.blueprint)
                if role == "minor-settlement" and hub_role == "minor-settlement":
                    connector_class = "local"
                else:
                    connector_class = "regional" if role in ("minor-settlement", "industry") else "local"
                params = ROAD_CLASS_ROUTING[connector_class]
                path = plan(
                    place.blueprint.id,
                    hub.blueprint.id,
                    road_class=connector_class,
                )
                if path is None:
                    continue
                options.append(
                    (
                        _cell_path_length(path.cells, width, height),
                        _cell_path_cost(
                            path.cells,
                            elevation,
                            crossing_mask,
                            tunnel_mask,
                            width,
                            slope_factor=params["slope_factor"],
                            water_factor=params["water_factor"],
                        ),
                        hub.blueprint.id,
                        path,
                        connector_class,
                    )
                )
            if not options:
                continue
            options.sort(key=operator.itemgetter(0, 1, 2))
            chosen = options[0][3]
            add(chosen, road_class=options[0][4])
            connected.add(place.blueprint.id)
            connector_count += 1

    secondary_count = 0
    settlement_roles = ("major-town", "minor-settlement", "industry", "signal")
    settlement_places = [
        place for place in places if _place_role(place.blueprint) in settlement_roles and _is_inhabited(place.blueprint)
    ]

    def split_graph_distances() -> dict[str, dict[str, float]]:
        temp_routes, _temp_junctions = _road_graph_segments(planned, places, crossing_mask, tunnel_mask, width, height)
        adjacency: dict[str, list[tuple[str, float]]] = {}
        for route in temp_routes:
            if route.kind != "road":
                continue
            adjacency.setdefault(route.from_id, []).append((route.to_id, route.length))
            adjacency.setdefault(route.to_id, []).append((route.from_id, route.length))
        all_distances: dict[str, dict[str, float]] = {}
        for source in settlement_places:
            start_id = source.blueprint.id
            distances: dict[str, float] = {start_id: 0.0}
            heap: list[tuple[float, str]] = [(0.0, start_id)]
            while heap:
                distance, node = heapq.heappop(heap)
                if distance > distances.get(node, math.inf):
                    continue
                for neighbor, weight in adjacency.get(node, ()):
                    candidate = distance + weight
                    if candidate < distances.get(neighbor, math.inf):
                        distances[neighbor] = candidate
                        heapq.heappush(heap, (candidate, neighbor))
            all_distances[start_id] = distances
        return all_distances

    secondary_candidates: list[dict[str, Any]] = []
    seen_secondary_pairs: set[tuple[str, str]] = set()
    for source in settlement_places:
        nearby = [
            other
            for other in settlement_places
            if other.blueprint.id != source.blueprint.id
            and math.hypot(other.x - source.x, other.y - source.y) <= 15.0
            and _unordered_pair(source.blueprint.id, other.blueprint.id) not in planned_index
            and _unordered_pair(source.blueprint.id, other.blueprint.id) not in seen_secondary_pairs
        ]
        nearby.sort(
            key=lambda other: (
                math.hypot(other.x - source.x, other.y - source.y),
                other.blueprint.id,
            )
        )
        for target in nearby[:3]:
            pair = _unordered_pair(source.blueprint.id, target.blueprint.id)
            if pair in planned_index or pair in seen_secondary_pairs:
                continue
            seen_secondary_pairs.add(pair)
            straight = math.hypot(target.x - source.x, target.y - source.y)
            if straight < 2.0:
                continue
            roles = {_place_role(source.blueprint), _place_role(target.blueprint)}
            road_class = "regional" if roles & {"major-town", "industry"} else "local"
            secondary_candidates.append(
                {
                    "from_id": source.blueprint.id,
                    "to_id": target.blueprint.id,
                    "straight": straight,
                    "road_class": road_class,
                }
            )
    rejected_secondary: set[tuple[str, str]] = set()
    while secondary_count < 5:
        distances = split_graph_distances()
        ranked: list[tuple[float, str, str, dict[str, Any]]] = []
        for candidate in secondary_candidates:
            pair = _unordered_pair(candidate["from_id"], candidate["to_id"])
            if pair in planned_index or pair in rejected_secondary:
                continue
            existing = distances.get(candidate["from_id"], {}).get(candidate["to_id"])
            if existing is None or candidate["straight"] <= 0:
                continue
            ratio = existing / candidate["straight"]
            if ratio < 1.4:
                continue
            ranked.append((-ratio, pair[0], pair[1], candidate))
        if not ranked:
            break
        ranked.sort(key=operator.itemgetter(0, 1, 2))
        candidate = ranked[0][3]
        pair = _unordered_pair(candidate["from_id"], candidate["to_id"])
        existing = distances[candidate["from_id"]][candidate["to_id"]]
        path = plan(
            candidate["from_id"],
            candidate["to_id"],
            road_class=candidate["road_class"],
        )
        if path is None:
            rejected_secondary.add(pair)
            continue
        new_length = _cell_path_length(path.cells, width, height)
        overlap = sum(1 for cell in path.cells if corridor[cell]) / max(1, len(path.cells))
        if new_length > existing * 0.75 or overlap > 0.85:
            rejected_secondary.add(pair)
            continue
        add(path, road_class=candidate["road_class"])
        secondary_count += 1

    trail_count = 0
    connected_places = [place for place in places if place.blueprint.id in connected and _is_inhabited(place.blueprint)]
    for place in generated_initial:
        if _place_role(place.blueprint) != "vault" or _is_inhabited(place.blueprint):
            continue
        if not connected_places:
            continue
        target = min(
            connected_places,
            key=lambda other: (
                math.hypot(other.x - place.x, other.y - place.y),
                other.blueprint.id,
            ),
        )
        path = plan(
            place.blueprint.id,
            target.blueprint.id,
            road_class="trail",
            kind="trail",
        )
        if path is None:
            continue
        planned.append(path)
        _mark_road_corridor(corridor, path.cells)
        trail_count += 1

    highway_paths = [path for path in planned if path.kind == "road" and path.road_class == "highway"]
    road_class_counts = {
        road_class: sum(1 for path in planned if path.road_class == road_class) for road_class in ROAD_CLASSES
    }
    network = {
        "logical_links": len(planned) - trail_count,
        "authored_links": authored_count,
        "corridor_links": len(corridor_pair_set),
        "backbone_links": len(highway_paths),
        "loop_links": len(loop_paths),
        "connector_links": connector_count,
        "secondary_connector_count": secondary_count,
        "trail_links": trail_count,
        "major_towns": major_ids,
        "loop_pairs": loop_pairs,
        "road_classes": road_class_counts,
    }
    return planned, network


def _road_graph_segments(
    planned: list[_RoutePath],
    places: list[GeneratedPlace],
    crossing_mask: bytearray | list[bool],
    tunnel_mask: bytearray,
    width: int,
    height: int,
) -> tuple[list[RouteLine], list[tuple[str, Point]]]:
    place_by_cell: dict[int, GeneratedPlace] = {}
    for place in places:
        place_by_cell[_cell_for_point(place.x, place.y, width, height)] = place
    adjacency: dict[int, set[int]] = {}
    used_cells: set[int] = set()
    for path in planned:
        cells = list(path.cells)
        used_cells.update(cells)
        for a, b in itertools.pairwise(cells):
            adjacency.setdefault(a, set()).add(b)
            adjacency.setdefault(b, set()).add(a)
    node_cells: set[int] = set()
    for path in planned:
        if path.cells:
            node_cells.add(path.cells[0])
            node_cells.add(path.cells[-1])
    for cell in used_cells:
        if len(adjacency.get(cell, ())) != 2 or cell in place_by_cell:
            node_cells.add(cell)
    node_ids: dict[int, str] = {}
    junctions: list[tuple[str, Point]] = []
    for cell in sorted(node_cells):
        if cell in place_by_cell:
            node_ids[cell] = place_by_cell[cell].blueprint.id
        else:
            ix = cell % width
            iy = cell // width
            node_id = f"junction-{ix:03d}-{iy:03d}"
            node_ids[cell] = node_id
            junctions.append((node_id, (round((ix + 0.5) / width * 100.0, 3), round((iy + 0.5) / height * 100.0, 3))))

    def point_for(cell: int) -> Point:
        if cell in place_by_cell:
            place = place_by_cell[cell]
            return (place.x, place.y)
        return (
            round((cell % width + 0.5) / width * 100.0, 3),
            round((cell // width + 0.5) / height * 100.0, 3),
        )

    unique_segments: dict[
        tuple[int, ...],
        tuple[list[int], str, str, tuple[str, ...]],
    ] = {}
    for path in planned:
        cells = list(path.cells)
        start = 0
        for index in range(1, len(cells)):
            if cells[index] in node_cells:
                segment = cells[start : index + 1]
                if len(segment) >= 2:
                    forward = tuple(segment)
                    backward = tuple(reversed(segment))
                    key = min(forward, backward)
                    existing = unique_segments.get(key)
                    if existing is None:
                        unique_segments[key] = (
                            list(key),
                            path.kind,
                            path.road_class,
                            path.corridors,
                        )
                    else:
                        existing_cells, existing_kind, existing_class, existing_corridors = existing
                        merged_kind = "road" if "road" in (existing_kind, path.kind) else "trail"
                        merged_class = _best_road_class(existing_class, path.road_class)
                        merged_corridors = tuple(sorted(set(existing_corridors) | set(path.corridors)))
                        unique_segments[key] = (
                            existing_cells,
                            merged_kind,
                            merged_class,
                            merged_corridors,
                        )
                start = index
    routes: list[RouteLine] = []
    used_ids: set[str] = set()
    ordered = sorted(
        unique_segments.items(),
        key=lambda item: (
            node_ids.get(item[1][0][0], ""),
            node_ids.get(item[1][0][-1], ""),
            item[0],
        ),
    )
    for _key, (cells, route_kind, route_class, corridor_ids) in ordered:
        from_cell = cells[0]
        to_cell = cells[-1]
        from_id = node_ids[from_cell]
        to_id = node_ids[to_cell]
        raw = [
            (
                (cell % width + 0.5) / width * 100.0,
                (cell // width + 0.5) / height * 100.0,
            )
            for cell in cells
        ]
        raw[0] = point_for(from_cell)
        raw[-1] = point_for(to_cell)
        simplified = _rdp(raw, ROAD_TOLERANCE)
        if len(simplified) < 2:
            simplified = [raw[0], raw[-1]]
        else:
            simplified[0] = raw[0]
            simplified[-1] = raw[-1]
        points = tuple(simplified)
        prefix = "trail" if route_kind == "trail" else "road"
        route_id = f"{prefix}-{from_id}-{to_id}"
        suffix = 2
        while route_id in used_ids:
            route_id = f"{prefix}-{from_id}-{to_id}-{suffix}"
            suffix += 1
        used_ids.add(route_id)
        bridges = _trace_route_spans(simplified, crossing_mask, width, height)
        tunnels = _merge_close_spans(_trace_route_spans(simplified, tunnel_mask, width, height), max_gap=1.5)
        routes.append(
            RouteLine(
                route_id,
                route_kind,
                from_id,
                to_id,
                points,
                _path_length(points),
                bridges,
                tunnels,
                road_class=route_class,
                corridors=corridor_ids,
            )
        )
    junctions.sort(key=operator.itemgetter(0))
    return routes, junctions


def _adjacency_from(route_list: list[RouteLine]) -> dict[str, list[tuple[str, float]]]:
    adjacency: dict[str, list[tuple[str, float]]] = {}
    for route in route_list:
        adjacency.setdefault(route.from_id, []).append((route.to_id, route.length))
        adjacency.setdefault(route.to_id, []).append((route.from_id, route.length))
    return adjacency


def _road_distances(
    adjacency: dict[str, list[tuple[str, float]]],
    start_id: str,
) -> dict[str, float]:
    distances: dict[str, float] = {start_id: 0.0}
    heap: list[tuple[float, str]] = [(0.0, start_id)]
    while heap:
        distance, node = heapq.heappop(heap)
        if distance > distances.get(node, math.inf):
            continue
        for neighbor, weight in adjacency.get(node, ()):
            candidate = distance + weight
            if candidate < distances.get(neighbor, math.inf):
                distances[neighbor] = candidate
                heapq.heappush(heap, (candidate, neighbor))
    return distances


def _trim_local_loops(edges: dict[tuple[str, str], RouteLine]) -> None:
    """Remove short dry driveways only when a nearby road already serves both ends."""
    for road in sorted(edges.values(), key=lambda edge: -edge.length):
        if road.kind != "road" or road.road_class != "local" or road.length > 4:
            continue
        if road.corridors or road.bridges or road.tunnels:
            continue
        pair = _unordered_pair(road.from_id, road.to_id)
        if not all(node.startswith("junction-") or node == "home" for node in pair):
            continue
        # A bypass must not divert traffic through a settlement or another vault.
        other_roads = [
            edge
            for nodes, edge in edges.items()
            if edge is not road
            and edge.kind == "road"
            and all(node.startswith("junction-") or node in pair for node in nodes)
        ]
        alternate = _road_distances(_adjacency_from(other_roads), road.from_id).get(road.to_id, math.inf)
        if alternate <= min(8.0, road.length * 3.0):
            del edges[pair]


def _cleanup_junction_clusters(
    routes: list[RouteLine],
    junctions: list[tuple[str, Point]],
    crossing_mask: bytearray | list[bool],
    tunnel_mask: bytearray,
    width: int,
    height: int,
    shortcut_mask: bytearray,
) -> tuple[list[RouteLine], list[tuple[str, Point]]]:
    """Conservatively merge nearby ordinary junctions joined by tiny edges."""
    junction_points = dict(junctions)
    node_classes: dict[str, set[str]] = {}
    protected: set[str] = set()
    for route in routes:
        if route.kind != "road":
            continue
        node_classes.setdefault(route.from_id, set()).add(route.road_class)
        node_classes.setdefault(route.to_id, set()).add(route.road_class)
        if route.bridges or route.tunnels:
            protected.add(route.from_id)
            protected.add(route.to_id)

    parent: dict[str, str] = {}

    def find(node: str) -> str:
        parent.setdefault(node, node)
        while parent[node] != node:
            parent[node] = parent[parent[node]]
            node = parent[node]
        return node

    def union(left: str, right: str) -> None:
        root_left = find(left)
        root_right = find(right)
        if root_left != root_right:
            parent[root_right] = root_left

    for route in routes:
        if route.kind != "road" or route.length >= 0.75 or route.bridges or route.tunnels:
            continue
        if not (route.from_id.startswith("junction-") and route.to_id.startswith("junction-")):
            continue
        if route.from_id in protected or route.to_id in protected:
            continue
        if node_classes.get(route.from_id) != {route.road_class}:
            continue
        if node_classes.get(route.to_id) != {route.road_class}:
            continue
        union(route.from_id, route.to_id)

    clusters: dict[str, list[str]] = {}
    for node in list(parent):
        clusters.setdefault(find(node), []).append(node)
    replacement: dict[str, str] = {}
    cleaned_points = dict(junction_points)
    for members in clusters.values():
        if len(members) < 2:
            continue
        ordered_members = sorted(members)
        representative = ordered_members[0]
        coords = [junction_points[member] for member in ordered_members if member in junction_points]
        if coords:
            cleaned_points[representative] = (
                round(sum(point[0] for point in coords) / len(coords), 3),
                round(sum(point[1] for point in coords) / len(coords), 3),
            )
        for member in ordered_members:
            replacement[member] = representative

    def mapped(node: str) -> str:
        return replacement.get(node, node)

    cleaned: list[RouteLine] = []
    for route in routes:
        from_id = mapped(route.from_id)
        to_id = mapped(route.to_id)
        if from_id == to_id:
            continue
        points = list(route.points)
        changed = False
        if from_id != route.from_id:
            points[0] = cleaned_points[from_id]
            changed = True
        if to_id != route.to_id:
            points[-1] = cleaned_points[to_id]
            changed = True
        point_tuple = tuple(points)
        if changed:
            length = _path_length(point_tuple)
            bridges = _trace_route_spans(points, crossing_mask, width, height)
            tunnels = _merge_close_spans(_trace_route_spans(points, tunnel_mask, width, height), max_gap=1.5)
        else:
            length = route.length
            bridges = route.bridges
            tunnels = route.tunnels
        cleaned.append(
            RouteLine(
                route.id,
                route.kind,
                from_id,
                to_id,
                point_tuple,
                length,
                bridges,
                tunnels,
                road_class=route.road_class,
                corridors=route.corridors,
            )
        )

    dedup: dict[tuple[str, str], RouteLine] = {}
    for route in cleaned:
        pair = _unordered_pair(route.from_id, route.to_id)
        existing = dedup.get(pair)
        if existing is None:
            dedup[pair] = route
            continue
        new_rank = (
            ROAD_CLASS_PRIORITY.get(route.road_class, 0),
            -route.length,
        )
        old_rank = (
            ROAD_CLASS_PRIORITY.get(existing.road_class, 0),
            -existing.length,
        )
        base = route if new_rank > old_rank else existing
        merged_class = _best_road_class(existing.road_class, route.road_class)
        merged_corridors = tuple(sorted(set(existing.corridors) | set(route.corridors)))
        merged_kind = "road" if "road" in (existing.kind, route.kind) else route.kind
        dedup[pair] = RouteLine(
            base.id,
            merged_kind,
            base.from_id,
            base.to_id,
            base.points,
            base.length,
            base.bridges,
            base.tunnels,
            road_class=merged_class,
            corridors=merged_corridors,
        )

    _trim_local_loops(dedup)

    # Remove redundant paved bends on dry ground. Keep bridge approaches, tunnel
    # mouths and junctions between different named corridors anchored.
    def straighten(points: list[Point]) -> list[Point]:
        direct = _rdp(points, 2.0)
        if len(direct) == len(points):
            return points
        if _trace_route_spans(direct, shortcut_mask, width, height):
            return points
        return direct

    for node in junction_points:
        incident = [r for pair, r in dedup.items() if node in pair]
        if len(incident) != 2:
            continue
        a, b = incident
        if a.road_class not in ("highway", "regional") or a.road_class != b.road_class or a.corridors != b.corridors:
            continue
        if a.bridges or b.bridges or a.tunnels or b.tunnels:
            continue
        left = a.from_id if a.to_id == node else a.to_id
        right = b.to_id if b.from_id == node else b.from_id
        pair = _unordered_pair(left, right)
        if pair in dedup:
            continue
        first = a.points if a.to_id == node else a.points[::-1]
        second = b.points if b.from_id == node else b.points[::-1]
        points = first + second[1:]
        del dedup[_unordered_pair(a.from_id, a.to_id)]
        del dedup[_unordered_pair(b.from_id, b.to_id)]
        dedup[pair] = replace(a, from_id=left, to_id=right, points=points, length=_path_length(points))

    for key, edge in dedup.items():
        if edge.road_class not in ("highway", "regional") or edge.bridges or edge.tunnels or len(edge.points) <= 2:
            continue
        points = tuple(straighten(list(edge.points)))
        dedup[key] = replace(edge, points=points, length=_path_length(points))

    ordered = sorted(
        dedup.values(),
        key=lambda route: (route.from_id, route.to_id, route.kind),
    )
    result: list[RouteLine] = []
    used_ids: set[str] = set()
    for route in ordered:
        prefix = "trail" if route.kind == "trail" else "road"
        route_id = f"{prefix}-{route.from_id}-{route.to_id}"
        suffix = 2
        while route_id in used_ids:
            route_id = f"{prefix}-{route.from_id}-{route.to_id}-{suffix}"
            suffix += 1
        used_ids.add(route_id)
        result.append(
            RouteLine(
                route_id,
                route.kind,
                route.from_id,
                route.to_id,
                route.points,
                route.length,
                route.bridges,
                route.tunnels,
                road_class=route.road_class,
                corridors=route.corridors,
            )
        )
    used_junctions = {node for route in result for node in (route.from_id, route.to_id) if node.startswith("junction-")}
    cleaned_junctions = sorted(
        (
            node,
            cleaned_points.get(node, junction_points.get(node, (0.0, 0.0))),
        )
        for node in used_junctions
    )
    return result, cleaned_junctions


def _network_physical_stats(
    blueprint: TerrainBlueprint,
    places: list[GeneratedPlace],
    routes: list[RouteLine],
) -> dict[str, Any]:
    road_routes = [route for route in routes if route.kind == "road"]
    road_length_by_class = {
        road_class: round(
            sum(route.length for route in routes if route.road_class == road_class),
            2,
        )
        for road_class in ROAD_CLASSES
    }
    short_segments = [route for route in road_routes if route.length < 1.0]
    short_junction_edges = [
        route
        for route in short_segments
        if route.from_id.startswith("junction-") and route.to_id.startswith("junction-")
    ]

    road_adjacency = _adjacency_from(road_routes)
    required_corridors_connected = True
    corridor_distances: dict[str, float] = {}
    for spec in blueprint.road_corridors:
        corridor_routes = [route for route in road_routes if spec.id in route.corridors]
        corridor_adjacency = _adjacency_from(corridor_routes)
        nodes = spec.via
        connected = True
        if nodes:
            seen = {nodes[0]}
            stack = [nodes[0]]
            while stack:
                node = stack.pop()
                for neighbor, _weight in corridor_adjacency.get(node, ()):
                    if neighbor not in seen:
                        seen.add(neighbor)
                        stack.append(neighbor)
            connected = all(node in seen for node in nodes)
        if spec.required and not connected:
            required_corridors_connected = False
        if len(nodes) >= 2 and connected:
            corridor_dist = _road_distances(corridor_adjacency, nodes[0]).get(nodes[-1])
            corridor_distances[spec.id] = round(corridor_dist, 2) if corridor_dist is not None else 9999.0
        else:
            corridor_distances[spec.id] = 9999.0 if spec.required else 0.0

    settlement_places = [
        place for place in places if _place_role(place.blueprint) in ("major-town", "minor-settlement")
    ]
    maximum_detour = 0.0
    for source in settlement_places:
        distances = _road_distances(road_adjacency, source.blueprint.id)
        for target in settlement_places:
            if target.blueprint.id <= source.blueprint.id:
                continue
            straight = math.hypot(target.x - source.x, target.y - source.y)
            if straight < 5.0:
                continue
            road_distance = distances.get(target.blueprint.id)
            if road_distance is None:
                continue
            maximum_detour = max(maximum_detour, road_distance / straight)

    return {
        "road_length_by_class": road_length_by_class,
        "unique_road_length": round(sum(route.length for route in road_routes), 2),
        "short_segment_count": len(short_segments),
        "short_junction_edge_count": len(short_junction_edges),
        "required_corridors_connected": required_corridors_connected,
        "corridor_distances": corridor_distances,
        "maximum_settlement_detour": round(maximum_detour, 2),
    }


def _validate_population(
    blueprint: TerrainBlueprint,
    places: list[GeneratedPlace],
    routes: list[RouteLine],
    fields: _PopulationFields,
    generated_ids: set[str],
) -> dict[str, Any]:
    width = fields.width
    height = fields.height
    role_counts = dict.fromkeys(PLACE_ROLES, 0)
    region_counts: dict[str, int] = {region.id: 0 for region in blueprint.regions}
    region_index = {region.id: index for index, region in enumerate(blueprint.regions)}
    for place in places:
        role_counts[_place_role(place.blueprint)] = role_counts.get(_place_role(place.blueprint), 0) + 1
        region_counts[place.region_id] = region_counts.get(place.region_id, 0) + 1
    deficits: list[str] = []
    for region in blueprint.regions:
        for role in PLACE_ROLES:
            quota = region.quotas.get(role, 0)
            actual = sum(1 for place in places if place.region_id == region.id and _place_role(place.blueprint) == role)
            if actual < quota:
                deficits.append(f"{region.id}:{role} missing {quota - actual}")
    spacing_violations = 0
    min_spacing = math.inf
    for left_index, left in enumerate(places):
        for right in places[left_index + 1 :]:
            distance = math.hypot(left.x - right.x, left.y - right.y)
            min_spacing = min(min_spacing, distance)
            left_role = _place_role(left.blueprint)
            right_role = _place_role(right.blueprint)
            violation = distance < GENERAL_MIN_SPACING
            if left_role == right_role:
                violation = violation or distance < ROLE_RULES[left_role]["peer_spacing"]
            if left_role == "vault" and right_role in ("major-town", "minor-settlement"):
                violation = violation or distance < (6.0 if right_role == "major-town" else 4.0)
            if right_role == "vault" and left_role in ("major-town", "minor-settlement"):
                violation = violation or distance < (6.0 if left_role == "major-town" else 4.0)
            if violation:
                spacing_violations += 1
    invalid = 0
    for place in places:
        cell = _cell_for_point(place.x, place.y, width, height)
        role = _place_role(place.blueprint)
        bad = (
            fields.water_mask[cell]
            or bool(fields.river_cells[cell])
            or bool(fields.tunnel_mask[cell])
            or place.elevation <= fields.sea_level + WATER_EPS
        )
        if place.blueprint.id in generated_ids and fields.slope[cell] > ROLE_RULES[role]["max_slope"]:
            bad = True
        expected_region = region_index.get(place.region_id)
        if expected_region is None or fields.primary[cell] != expected_region:
            bad = True
        if bad:
            invalid += 1
    adjacency: dict[str, set[str]] = {}
    weighted: dict[str, list[tuple[str, float]]] = {}
    for route in routes:
        if route.kind not in ("road", "trail"):
            continue
        weighted.setdefault(route.from_id, []).append((route.to_id, route.length))
        weighted.setdefault(route.to_id, []).append((route.from_id, route.length))
        if route.kind != "road":
            continue
        adjacency.setdefault(route.from_id, set()).add(route.to_id)
        adjacency.setdefault(route.to_id, set()).add(route.from_id)
    reachable: set[str] = set()
    home_place = next((place for place in places if place.blueprint.id == "home"), None)
    if home_place is not None:
        stack = ["home"]
        reachable.add("home")
        while stack:
            node = stack.pop()
            for neighbor in adjacency.get(node, ()):
                if neighbor not in reachable:
                    reachable.add(neighbor)
                    stack.append(neighbor)

    def distances_from(start_id: str) -> dict[str, float]:
        if start_id not in weighted:
            return {}
        found: dict[str, float] = {start_id: 0.0}
        heap: list[tuple[float, str]] = [(0.0, start_id)]
        while heap:
            distance, node = heapq.heappop(heap)
            if distance > found.get(node, math.inf):
                continue
            for neighbor, weight in weighted.get(node, ()):
                candidate = distance + weight
                if candidate < found.get(neighbor, math.inf):
                    found[neighbor] = candidate
                    heapq.heappush(heap, (candidate, neighbor))
        return found

    route_distances = distances_from("home") if home_place is not None else {}
    eastern_distances = distances_from("tidewater")
    tidewater_to_bazaar = eastern_distances.get("bazaar")
    without_home_adjacency: dict[str, set[str]] = {}
    for route in routes:
        if route.kind != "road":
            continue
        if route.from_id == "home" or route.to_id == "home":
            continue
        without_home_adjacency.setdefault(route.from_id, set()).add(route.to_id)
        without_home_adjacency.setdefault(route.to_id, set()).add(route.from_id)
    major_ids = [place.blueprint.id for place in places if _place_role(place.blueprint) == "major-town"]
    seen_major: set[str] = set()
    if major_ids:
        stack = [major_ids[0]]
        seen_major.add(major_ids[0])
        while stack:
            node = stack.pop()
            for neighbor in without_home_adjacency.get(node, ()):
                if neighbor not in seen_major:
                    seen_major.add(neighbor)
                    stack.append(neighbor)
    major_towns_without_home = all(major_id in seen_major for major_id in major_ids)
    inhabited = [place for place in places if _is_inhabited(place.blueprint)]
    connected_inhabited = sum(1 for place in inhabited if place.blueprint.id in reachable)
    early_discoveries = 0
    for place in places:
        if place.blueprint.id == "home" or home_place is None:
            continue
        distance = route_distances.get(place.blueprint.id)
        if distance is None:
            distance = math.hypot(place.x - home_place.x, place.y - home_place.y)
        if distance <= 15.0:
            early_discoveries += 1
    rivals = [place for place in places if place.blueprint.raidable and not place.blueprint.home]
    nearest_rival = math.inf
    for place in rivals:
        distance = route_distances.get(place.blueprint.id)
        if distance is None and home_place is not None:
            distance = math.hypot(place.x - home_place.x, place.y - home_place.y)
        if distance is not None:
            nearest_rival = min(nearest_rival, distance)
    return {
        "total": len(places),
        "by_role": {role: count for role, count in role_counts.items() if count > 0},
        "by_region": region_counts,
        "quotas_met": not deficits,
        "deficits": deficits,
        "spacing_violations": spacing_violations,
        "min_spacing": 0.0 if not math.isfinite(min_spacing) else round(min_spacing, 2),
        "invalid_placements": invalid,
        "inhabited_total": len(inhabited),
        "inhabited_connected": connected_inhabited,
        "early_discoveries": early_discoveries,
        "rival_count": len(rivals),
        "nearest_rival_distance": (0.0 if not math.isfinite(nearest_rival) else round(nearest_rival, 2)),
        "major_towns_without_home": major_towns_without_home,
        "tidewater_to_bazaar": (round(tidewater_to_bazaar, 2) if tidewater_to_bazaar is not None else 9999.0),
    }


def _placement_checksum(
    places: list[GeneratedPlace],
    roads: list[RouteLine],
    rails: list[RouteLine],
) -> str:
    digest = hashlib.blake2b(digest_size=12)
    for place in places:
        item = place.blueprint
        digest.update(f"{item.id}:{item.role}:{place.x:.3f}:{place.y:.3f}:{place.biome}".encode())
    for route in (*roads, *rails):
        corridors = ",".join(route.corridors)
        digest.update(
            f"{route.id}:{route.kind}:{route.road_class}:{corridors}:{route.from_id}:{route.to_id}:{route.length:.2f}".encode()
        )
        for x, y in route.points:
            digest.update(f"{x:.2f},{y:.2f};".encode())
    return digest.hexdigest()


def _classify_cell(
    noise: ValueNoise,
    ix: int,
    iy: int,
    *,
    latitude: float,
    elevation: float,
    gradient: float,
    base_temperature: float,
    base_moisture: float,
    water_distance: int,
    river_proximity: float,
    sea_level: float,
) -> tuple[float, float, int]:
    """Temperature, moisture and biome index of one cell."""
    temperature = _clamp(
        base_temperature
        + 0.1 * (latitude - 0.5)
        - elevation * 0.44
        + (noise.fbm(ix * 0.018, iy * 0.018, 2) - 0.5) * 0.07,
        0.0,
        1.0,
    )
    wet = 0.0
    if water_distance >= 0:
        wet += 0.34 * math.exp(-water_distance / 11.0)
    wet += 0.16 * river_proximity
    moisture = _clamp(
        base_moisture + wet + (noise.fbm(ix * 0.022 + 40.0, iy * 0.022 + 9.0, 3) - 0.5) * 0.12,
        0.0,
        1.0,
    )
    sea_near = 0 <= water_distance <= 2 and elevation < sea_level + 0.09
    if elevation > 0.78 or (temperature < 0.16 and elevation > 0.6):
        biome = 0  # alpine
    elif gradient > 0.055 or elevation > 0.72:
        biome = 1  # rock
    elif sea_near and moisture > 0.6:
        biome = 2  # marsh
    elif sea_near:
        biome = 3  # shore
    elif moisture > 0.63 and temperature > 0.2:
        biome = 4  # forest
    elif moisture > 0.47:
        biome = 5  # grassland
    elif moisture > 0.3:
        biome = 6  # scrub
    else:
        biome = 7  # badlands
    return temperature, moisture, biome


def generate_terrain(blueprint: TerrainBlueprint) -> GeneratedTerrain:
    width = blueprint.width
    height = blueprint.height
    n = width * height
    elevation, fields, primary = _base_height_field(blueprint)
    _flatten_anchors(elevation, blueprint)
    _hydraulic_erosion(elevation, blueprint)
    _flatten_anchors(elevation, blueprint, radius=3.2, core=1.6)

    water_level, rivers, water_distance, accumulation, river_cells = _hydrology(elevation, blueprint)
    water_mask = [level > 0.0 for level in water_level]
    crossing_mask = bytearray(n)
    for index in range(n):
        if water_mask[index] or river_cells[index]:
            crossing_mask[index] = 1
    river_proximity = _river_proximity(rivers, width, height)
    noise = ValueNoise(blueprint.seed + ":climate")
    biome = [0] * n
    temp_field = [0.0] * n
    moist_field = [0.0] * n
    for i in range(n):
        ix = i % width
        iy = i // width
        gradient = _slope_at(elevation, width, height, ix, iy)
        temp_field[i], moist_field[i], biome[i] = _classify_cell(
            noise,
            ix,
            iy,
            latitude=(iy + 0.5) / height,
            elevation=elevation[i],
            gradient=gradient,
            base_temperature=fields["temperature"][i],
            base_moisture=fields["moisture"][i],
            water_distance=water_distance[i],
            river_proximity=river_proximity[i],
            sea_level=blueprint.sea_level,
        )

    tunnel_mask = bytearray(1 if elevation[index] >= TUNNEL_LEVEL else 0 for index in range(n))
    for index in range(n):
        if tunnel_mask[index]:
            # High mountain cells are tunneled rather than bridged even if a river head passes there.
            crossing_mask[index] = 0

    # Snap places onto dry gentle cells and report their final terrain.
    places: list[GeneratedPlace] = []
    place_by_id: dict[str, GeneratedPlace] = {}
    wet = [bool(water or river) for water, river in zip(water_mask, river_cells, strict=True)]
    for place in blueprint.places:
        cell = _snap_place_cell(place, elevation, wet, width, height, blueprint.sea_level)
        cx = cell % width
        cy = cell // width
        x = (cx + 0.5) / width * 100.0
        y = (cy + 0.5) / height * 100.0
        generated = GeneratedPlace(
            blueprint=place,
            x=round(x, 3),
            y=round(y, 3),
            region_id=place.region_id,
            elevation=elevation[cell],
            biome=blueprint.biomes[biome[cell]],
        )
        places.append(generated)
        place_by_id[place.id] = generated

    authored_places = list(places)
    population_fields = _build_population_fields(
        blueprint,
        elevation,
        water_mask,
        biome,
        primary,
        water_distance,
        river_cells,
        tunnel_mask,
        authored_places,
    )
    generated_initial, relaxed_initial = _populate_initial_places(blueprint, authored_places, population_fields)
    places.extend(generated_initial)
    for place in generated_initial:
        place_by_id[place.blueprint.id] = place

    planned_paths, network_stats = _plan_road_network(
        blueprint,
        places,
        authored_places,
        generated_initial,
        elevation,
        crossing_mask,
        tunnel_mask,
    )
    road_routes, junctions = _road_graph_segments(planned_paths, places, crossing_mask, tunnel_mask, width, height)
    # A dry centreline can still put the pavement on a river bank. Reserve a
    # shoulder around water and reject new shortcuts through steep ground.
    blocked = bytearray(tunnel_mask[i] or water_distance[i] * 100 / max(width, height) <= 0.9 for i in range(n))
    shortcut_mask = bytearray(
        blocked[i] or _slope_at(elevation, width, height, i % width, i // width) > 0.05 for i in range(n)
    )
    road_routes, junctions = _cleanup_junction_clusters(
        road_routes, junctions, crossing_mask, tunnel_mask, width, height, shortcut_mask
    )
    # Run after junction simplification so it cannot erase the traverses.
    for index, road in enumerate(road_routes):
        if road.road_class not in ("regional", "highway") or road.bridges or road.tunnels:
            continue
        path = tuple(_add_road_switchbacks(list(road.points), elevation, blocked, width, height, []))
        if path != road.points:
            road_routes[index] = replace(road, points=path, length=_path_length(path))
    network_stats["segments"] = len(road_routes)
    network_stats["junctions"] = len(junctions)
    rail_routes: list[RouteLine] = []
    for start, end in blueprint.rail_links:
        route = _build_rail_route(
            start,
            end,
            place_by_id,
            elevation,
            crossing_mask,
            tunnel_mask,
            blueprint,
        )
        if route is not None:
            rail_routes.append(route)

    generated_caches, relaxed_caches = _populate_caches(
        blueprint,
        authored_places,
        generated_initial,
        population_fields,
        [*road_routes, *rail_routes],
    )
    places.extend(generated_caches)
    for place in generated_caches:
        place_by_id[place.blueprint.id] = place
    generated_ids = {place.blueprint.id for place in (*generated_initial, *generated_caches)}
    population_validation = _validate_population(
        blueprint,
        places,
        [*road_routes, *rail_routes],
        population_fields,
        generated_ids,
    )
    population_validation["generated_places"] = len(generated_initial) + len(generated_caches)
    population_validation["relaxed_placements"] = relaxed_initial + relaxed_caches
    placement_checksum = _placement_checksum(places, road_routes, rail_routes)
    population_validation["placement_checksum"] = placement_checksum
    network_stats.update(_network_physical_stats(blueprint, places, [*road_routes, *rail_routes]))

    # Region summaries by primary blueprint cell membership.
    summaries: dict[str, RegionSummary] = {}
    for region_index, region in enumerate(blueprint.regions):
        cells = [i for i in range(n) if primary[i] == region_index]
        if not cells:
            continue
        mean_elev = sum(elevation[i] for i in cells) / len(cells)
        counts: dict[str, int] = {}
        for i in cells:
            name = blueprint.biomes[biome[i]]
            counts[name] = counts.get(name, 0) + 1
        shares = {name: count / len(cells) for name, count in counts.items()}
        summaries[region.id] = RegionSummary(region_id=region.id, mean_elevation=mean_elev, biome_shares=shares)

    checksum = _checksum(elevation, water_level, biome, blueprint)
    stats = {
        "land_cells": sum(1 for wet in water_mask if not wet),
        "water_cells": sum(1 for wet in water_mask if wet),
        "river_lines": len(rivers),
        "river_points": sum(len(river.points) for river in rivers),
        "river_threshold": max(8, int(n * RIVER_THRESHOLD_FRACTION)),
        "temperature_range": (min(temp_field), max(temp_field)),
        "moisture_range": (min(moist_field), max(moist_field)),
        "accumulation_max": max(accumulation),
        "population": population_validation,
        "network": network_stats,
        "placement_checksum": placement_checksum,
    }
    return GeneratedTerrain(
        blueprint=blueprint,
        elevation=elevation,
        water_level=water_level,
        biome=biome,
        rivers=rivers,
        roads=road_routes,
        rails=rail_routes,
        places=places,
        region_summaries=summaries,
        checksum=checksum,
        placement_checksum=placement_checksum,
        junctions=junctions,
        stats=stats,
        flow=accumulation,
        region_index=primary,
        temperature=temp_field,
        moisture=moist_field,
    )


def _slope_at(elevation: list[float], width: int, height: int, x: int, y: int) -> float:
    left = elevation[y * width + max(0, x - 1)]
    right = elevation[y * width + min(width - 1, x + 1)]
    up = elevation[max(0, y - 1) * width + x]
    down = elevation[min(height - 1, y + 1) * width + x]
    dx = (right - left) * width / 200.0
    dy = (down - up) * height / 200.0
    return math.hypot(dx, dy)


def _river_proximity(rivers: list[RiverLine], width: int, height: int) -> list[float]:
    # Rasterize river vertices into cells and blur the presence a few cells outward.
    n = width * height
    grid = [0.0] * n
    for river in rivers:
        for x, y in river.points:
            ix = min(width - 1, max(0, int(x / 100.0 * width)))
            iy = min(height - 1, max(0, int(y / 100.0 * height)))
            grid[iy * width + ix] = 1.0
    return _spread_river_cells(grid, width, height)


def _spread_river_cells(grid: list[float], width: int, height: int) -> list[float]:
    _box_blur(grid, width, height, radius=max(2, width // 80), passes=2)
    peak = max(grid) if grid else 0.0
    if peak <= 0.0:
        return grid
    return [min(1.0, value / peak * 1.8) for value in grid]


def _snap_place_cell(
    place: PlaceBlueprint,
    elevation: list[float],
    water_mask: list[bool],
    width: int,
    height: int,
    sea_level: float,
) -> int:
    ix, iy = _place_cell(place, width, height)
    start = iy * width + ix
    seen = bytearray(width * height)
    queue = deque([start])
    seen[start] = 1
    while queue:
        i = queue.popleft()
        if not water_mask[i] and elevation[i] > sea_level + WATER_EPS:
            return i
        x = i % width
        y = i // width
        for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (1, -1), (-1, 1), (1, 1)):
            nx = x + dx
            ny = y + dy
            if nx < 0 or nx >= width or ny < 0 or ny >= height:
                continue
            ni = ny * width + nx
            if seen[ni]:
                continue
            seen[ni] = 1
            queue.append(ni)
    raise ValueError(f"Place {place.id} has no dry land within reach")


def _build_rail_route(
    start_id: str,
    end_id: str,
    places: dict[str, GeneratedPlace],
    elevation: list[float],
    water_mask: list[bool] | bytearray,
    tunnel_mask: bytearray,
    blueprint: TerrainBlueprint,
) -> RouteLine | None:
    start_place = places.get(start_id)
    end_place = places.get(end_id)
    if start_place is None or end_place is None:
        return None
    width = blueprint.width
    height = blueprint.height
    start = _cell_for_point(start_place.x, start_place.y, width, height)
    end = _cell_for_point(end_place.x, end_place.y, width, height)
    cells = _astar(
        cells_start=start,
        cells_end=end,
        elevation=elevation,
        water_mask=water_mask,
        tunnel_mask=tunnel_mask,
        width=width,
        height=height,
        rail=True,
    )
    points = [(start_place.x, start_place.y)]
    if cells:
        # The validated pivots are necessary even for shallow detours. RDP
        # could erase one and send the track back through a blocked cell.
        cells = _straighten_rail(cells, elevation, water_mask, tunnel_mask, width, height)
        points.extend(
            ((cell % width + 0.5) / width * 100.0, (cell // width + 0.5) / height * 100.0) for cell in cells[1:-1]
        )
    points.append((end_place.x, end_place.y))
    final_points = tuple(points)
    return RouteLine(
        f"rail-{start_id}-{end_id}",
        "rail",
        start_id,
        end_id,
        final_points,
        _path_length(final_points),
        _trace_route_spans(points, water_mask, width, height),
        _merge_close_spans(_trace_route_spans(points, tunnel_mask, width, height), max_gap=1.5),
        road_class="rail",
    )


def _cell_for_point(x: float, y: float, width: int, height: int) -> int:
    ix = min(width - 1, max(0, int(x / 100.0 * width)))
    iy = min(height - 1, max(0, int(y / 100.0 * height)))
    return iy * width + ix


def _astar(
    *,
    cells_start: int,
    cells_end: int,
    elevation: list[float],
    water_mask: list[bool] | bytearray,
    tunnel_mask: bytearray,
    width: int,
    height: int,
    rail: bool,
    road_corridor: bytearray | None = None,
    slope_factor: float | None = None,
    water_factor: float | None = None,
    corridor_factor: float = 0.68,
    avoid_mask: bytearray | None = None,
    avoid_penalty: float = 4.0,
    allow_tunnels: bool = True,
) -> list[int] | None:
    if cells_start == cells_end:
        return [cells_start]
    n = width * height
    inf = math.inf
    g = [inf] * n
    came = [-1] * n
    closed = bytearray(n)
    g[cells_start] = 0.0
    goal_x = cells_end % width
    goal_y = cells_end // width

    def heuristic(index: int) -> float:
        return math.hypot((index % width) - goal_x, (index // width) - goal_y)

    slope_factor = slope_factor if slope_factor is not None else (3000.0 if rail else 900.0)
    water_factor = water_factor if water_factor is not None else (45.0 if rail else 13.0)
    heuristic_scale = min(1.0, corridor_factor) if road_corridor is not None and not rail else 1.0
    heap: list[tuple[float, float, int]] = [(heuristic(cells_start) * heuristic_scale, 0.0, cells_start)]
    neighbors = ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (1, -1), (-1, 1), (1, 1))
    while heap:
        _f, cost, i = heapq.heappop(heap)
        if closed[i]:
            continue
        if i == cells_end:
            path = [i]
            cursor = came[i]
            while cursor != -1:
                path.append(cursor)
                cursor = came[cursor]
            path.reverse()
            return path
        closed[i] = 1
        ix = i % width
        iy = i // width
        for dx, dy in neighbors:
            nx = ix + dx
            ny = iy + dy
            if nx < 0 or nx >= width or ny < 0 or ny >= height:
                continue
            j = ny * width + nx
            if closed[j]:
                continue
            if not allow_tunnels and tunnel_mask[j]:
                continue
            step = 1.41421356237 if dx != 0 and dy != 0 else 1.0
            dh = abs(elevation[j] - elevation[i])
            if tunnel_mask[j]:
                # Boring through a mountain is cheaper than a long contour detour or a
                # near-vertical crawl over the peak; the tunnel span is rendered separately.
                move_cost = step * (1.08 if rail else 1.26)
            else:
                water_cost = water_factor if water_mask[j] else 0.0
                move_cost = step * (1.0 + slope_factor * dh * dh + water_cost)
            if road_corridor is not None and not rail and road_corridor[j]:
                move_cost *= corridor_factor
            if avoid_mask is not None and avoid_mask[j]:
                move_cost *= avoid_penalty
            new_cost = cost + move_cost
            if new_cost < g[j]:
                g[j] = new_cost
                came[j] = i
                heapq.heappush(heap, (new_cost + heuristic(j) * heuristic_scale, new_cost, j))
    return None


def _span_runs(
    cells: list[int],
    mask: bytearray | list[bool],
    width: int,
    height: int,
) -> tuple[tuple[Point, ...], ...]:
    """Contiguous marked runs along a routed cell path, including their land abutments."""
    spans: list[tuple[Point, ...]] = []
    index = 0
    while index < len(cells):
        if not mask[cells[index]]:
            index += 1
            continue
        start = max(0, index - 1)
        last = index
        while last + 1 < len(cells) and mask[cells[last + 1]]:
            last += 1
        end = min(len(cells) - 1, last + 1)
        span_cells = cells[start : end + 1]
        if len(span_cells) >= 2:
            spans.append(
                tuple(
                    (
                        ((cell % width) + 0.5) / width * 100.0,
                        ((cell // width) + 0.5) / height * 100.0,
                    )
                    for cell in span_cells
                )
            )
        index = last + 1
    return tuple(spans)


def _trace_route_spans(
    points: list[Point],
    mask: bytearray | list[bool],
    width: int,
    height: int,
) -> tuple[tuple[Point, ...], ...]:
    """Crossing spans along the simplified route geometry, including land abutments.

    Spans are traced from the final polyline (not just the routed cell list) so RDP
    corners that clip a river or shoreline are still exported as bridges/tunnels.
    """
    if len(points) < 2:
        return ()
    spacing = min(100.0 / width, 100.0 / height) * 0.5
    samples: list[Point] = [points[0]]
    for a, b in itertools.pairwise(points):
        distance = math.hypot(b[0] - a[0], b[1] - a[1])
        steps = max(1, math.ceil(distance / max(spacing, 1e-6)))
        for step in range(1, steps + 1):
            t = step / steps
            samples.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    flags = []
    for x, y in samples:
        ix = min(width - 1, max(0, int(x / 100.0 * width)))
        iy = min(height - 1, max(0, int(y / 100.0 * height)))
        flags.append(bool(mask[iy * width + ix]))
    spans: list[tuple[Point, ...]] = []
    index = 0
    while index < len(samples):
        if not flags[index]:
            index += 1
            continue
        last = index
        while last + 1 < len(samples) and flags[last + 1]:
            last += 1
        start = max(0, index - 1)
        end = min(len(samples) - 1, last + 1)
        if end > start:
            spans.append(tuple(samples[start : end + 1]))
        index = last + 1
    return tuple(spans)


def _merge_close_spans(
    spans: tuple[tuple[Point, ...], ...],
    max_gap: float,
) -> tuple[tuple[Point, ...], ...]:
    merged: list[tuple[Point, ...]] = []
    for span in spans:
        if not span:
            continue
        if merged and math.dist(merged[-1][-1], span[0]) <= max_gap:
            merged[-1] += span
        else:
            merged.append(span)
    return tuple(merged)


def _bridge_spans(
    cells: list[int],
    width: int,
    height: int,
    crossing_mask: list[bool] | bytearray,
) -> tuple[tuple[Point, ...], ...]:
    return _span_runs(cells, crossing_mask, width, height)


def _add_road_switchbacks(
    points: list[Point],
    elevation: list[float],
    crossing_mask: list[bool] | bytearray,
    width: int,
    height: int,
    special_spans: list[Point],
) -> list[Point]:
    """Fit a pair of hairpins to the steepest sustained climb on each straight."""
    if len(points) < 2:
        return points

    def altitude(p: Point) -> float:
        # Match the rendered heightfield between cell centres.
        x, y = p[0] * (width - 1) / 100, p[1] * (height - 1) / 100
        ix, iy = min(int(x), width - 2), min(int(y), height - 2)
        i = iy * width + ix
        fx, fy = x - ix, y - iy
        top = elevation[i] * (1 - fx) + elevation[i + 1] * fx
        bottom = elevation[i + width] * (1 - fx) + elevation[i + width + 1] * fx
        return top * (1 - fy) + bottom * fy

    def peak_grade(path: list[Point]) -> float:
        # Compare one map unit of travel at a time, including the rounded turns.
        heights = [altitude(path[0])]
        remaining = 0.25
        for p, q in itertools.pairwise(path):
            distance = math.dist(p, q)
            while remaining <= distance:
                t = remaining / distance
                heights.append(altitude((p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t)))
                remaining += 0.25
            remaining -= distance
        peak = max(abs(a - b) for a, b in zip(heights, heights[4:], strict=False))
        tail = 1.25 - remaining
        return max(peak, abs(altitude(path[-1]) - heights[-5]) / tail)

    def grade(a: Point, b: Point) -> float:
        return abs(altitude(b) - altitude(a)) / math.dist(a, b)

    result = [points[0]]
    for a, b in itertools.pairwise(points):
        length = math.dist(a, b)
        if length < 4:
            result.append(b)
            continue
        dx, dy = (b[0] - a[0]) / length, (b[1] - a[1]) / length
        count = math.ceil(length * 2)
        samples = [(a[0] + dx * length * i / count, a[1] + dy * length * i / count) for i in range(count + 1)]
        samples[-1] = b
        # A long flat approach can hide a short, steep climb to a settlement.
        window = min(count, 10)
        start, end = max(zip(samples, samples[window:], strict=False), key=lambda pair: grade(*pair))
        # Carry the switchback to a nearby crest instead of leaving a short steep stub.
        if math.dist(a, start) < 1:
            start = a
        if math.dist(b, end) < 1:
            end = b
        slope = grade(start, end)
        if slope <= ROAD_SWITCHBACK_GRADE or any(math.dist(p, s) <= 2 for p in (start, end) for s in special_spans):
            result.append(b)
            continue

        run = math.dist(start, end)
        best: list[Point] = []
        best_grade = peak_grade([start, end])
        for offset in (2.8, -2.8, 3.6, -3.6):
            for lower, upper in ((0.32, 0.68), (0.4, 0.76), (0.24, 0.6)):
                first = (start[0] + dx * run * lower - dy * offset, start[1] + dy * run * lower + dx * offset)
                second = (start[0] + dx * run * upper + dy * offset, start[1] + dy * run * upper - dx * offset)
                corners = [start, first, second, end]
                if any(not (1 <= x <= 99 and 1 <= y <= 99) for x, y in corners):
                    continue
                # Round the hairpins so the two edges of the pavement don't fold over.
                path = [start]
                for prev, turn, following in zip(corners, corners[1:], corners[2:], strict=False):
                    for step in range(9):
                        t = step / 8
                        u = (1 - t) ** 2 * 1.55 / math.dist(prev, turn)
                        v = t**2 * 1.55 / math.dist(following, turn)
                        path.append(
                            (
                                turn[0] + u * (prev[0] - turn[0]) + v * (following[0] - turn[0]),
                                turn[1] + u * (prev[1] - turn[1]) + v * (following[1] - turn[1]),
                            )
                        )
                path.append(end)
                worst = peak_grade(path)
                if worst < best_grade and not _trace_route_spans(path, crossing_mask, width, height):
                    best, best_grade = path, worst
        if best:
            result.extend(p for p in best if p not in (a, b))
        result.append(b)
    return result


def _rail_shortcut_ok(
    a_index: int,
    b_index: int,
    elevation: list[float],
    crossing_mask: bytearray | list[bool],
    tunnel_mask: bytearray,
    width: int,
    height: int,
) -> bool:
    ax, ay = a_index % width, a_index // width
    bx, by = b_index % width, b_index // width
    steps = max(2, int(math.hypot(bx - ax, by - ay) * 2))
    previous = a_index
    for step in range(1, steps + 1):
        t = step / steps
        ix = round(ax + (bx - ax) * t)
        iy = round(ay + (by - ay) * t)
        ix = min(width - 1, max(0, ix))
        iy = min(height - 1, max(0, iy))
        cell = iy * width + ix
        if crossing_mask[cell]:
            return False
        if step > 0 and not (tunnel_mask[cell] and tunnel_mask[previous]):
            dx = (ix - (previous % width)) * 100.0 / width
            dy = (iy - (previous // width)) * 100.0 / height
            distance = math.hypot(dx, dy)
            if distance > 1e-6:
                grade = abs(elevation[cell] - elevation[previous]) / distance
                if grade > RAIL_MAX_GRADE * RAIL_GRADE_TOLERANCE:
                    return False
        previous = cell
    return True


def _straighten_rail(
    cells: list[int],
    elevation: list[float],
    crossing_mask: bytearray | list[bool],
    tunnel_mask: bytearray,
    width: int,
    height: int,
) -> list[int]:
    """Greedy line-of-sight shortcutting: keep rails straight while holding a grade limit."""
    if len(cells) <= 2:
        return cells
    straightened = [cells[0]]
    index = 0
    while index < len(cells) - 1:
        candidate = len(cells) - 1
        while candidate > index + 1 and not _rail_shortcut_ok(
            cells[index], cells[candidate], elevation, crossing_mask, tunnel_mask, width, height
        ):
            candidate -= 1
        straightened.append(cells[candidate])
        index = candidate
    # The farthest reachable cell can leave a short, sharply angled final leg.
    # Prefer the shortest legal two-leg approach along the original A* path.
    if len(straightened) >= 3:
        start, bend, end = straightened[-3:]
        terrain = (elevation, crossing_mask, tunnel_mask, width, height)
        candidates = cells[cells.index(start) + 1 : -1]
        for pivot in sorted(candidates, key=lambda cell: _cell_path_length((start, cell, end), width, height)):
            if pivot == bend:
                break
            if _rail_shortcut_ok(start, pivot, *terrain) and _rail_shortcut_ok(pivot, end, *terrain):
                straightened[-2] = pivot
                break
    return straightened


def _rdp(points: list[Point], tolerance: float) -> list[Point]:
    if len(points) <= 2:
        return points
    start = points[0]
    end = points[-1]
    dx = end[0] - start[0]
    dy = end[1] - start[1]
    denominator = math.hypot(dx, dy)
    if denominator < 1e-9:
        max_distance = 0.0
        max_index = 0
        for i in range(1, len(points) - 1):
            distance = math.hypot(points[i][0] - start[0], points[i][1] - start[1])
            if distance > max_distance:
                max_distance = distance
                max_index = i
    else:
        max_distance = 0.0
        max_index = 0
        for i in range(1, len(points) - 1):
            px = points[i][0] - start[0]
            py = points[i][1] - start[1]
            distance = abs(dx * py - dy * px) / denominator
            if distance > max_distance:
                max_distance = distance
                max_index = i
    if max_distance > tolerance:
        left = _rdp(points[: max_index + 1], tolerance)
        right = _rdp(points[max_index:], tolerance)
        return left[:-1] + right
    return [start, end]


def _path_length(points: tuple[Point, ...] | list[Point]) -> float:
    total = 0.0
    for i in range(1, len(points)):
        total += math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
    return total


def _checksum(elevation: list[float], water_level: list[float], biome: list[int], blueprint: TerrainBlueprint) -> str:
    digest = hashlib.blake2b(digest_size=12)
    digest.update(f"{blueprint.version}:{blueprint.seed}:{blueprint.width}x{blueprint.height}".encode())
    digest.update(bytes(int(_clamp(value, 0.0, 1.0) * 255) for value in elevation))
    digest.update(bytes(0 if level <= 0.0 else int(_clamp(level, 0.0, 1.0) * 255) + 1 for level in water_level))
    digest.update(bytes(biome))
    return digest.hexdigest()
