"""Export the biome guide an illustrated map plate is painted from, and check a painted plate against the world.

The plate is art: an image model paints it from the guide, so it can drift. `check` downsamples the plate to the
world grid, learns each biome's painted colour from the cells the grid says are that biome, and reclassifies every
cell by nearest colour. A plate passes when most cells and nearly all water land where the world has them.

    uv run --project backend python scripts/world_plate.py guide out/guide.png
    uv run --project backend python scripts/world_plate.py check painted.png [--write frontend/src/assets/map/]

Without `--world` both commands regenerate the v1 world. A v2 world is built around the live registry, so pass its
stored snapshot instead: `--world world.json`, the saved `GET /api/v1/map/world` response. Its guide adds relief
shading from the elevation and draws the rivers.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path
from types import SimpleNamespace

from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from app.services.map import heightmap
from app.services.map.world_generation import (
    WorldConfig,
    WorldRecipe,
    generate_world,
    snapshot_checksum,
)

GUIDE_COLOURS = {
    "wasteland": (139, 90, 43),
    "forest": (75, 94, 48),
    "ruins": (104, 98, 80),
    "hills": (132, 120, 94),
    "mountains": (200, 194, 182),
    "water": (90, 115, 130),
}
RIVER_COLOUR = (70, 110, 140)
# Relief: light from the north-west, as the procedural map shades it. Ground rising east or south faces west or
# north, towards the light, so the gradient reads east-minus-west, south-minus-north.
RELIEF_GAIN = 0.02
MIN_AGREEMENT = 0.85
MIN_WATER_RECALL = 0.8
PLATE_SIZE = 2048


def _world(snapshot: Path | None):
    if snapshot is not None:
        data = json.loads(snapshot.read_text())
        world = SimpleNamespace(
            width=data["width"],
            height=data["height"],
            terrain=data["terrain"],
            elevation=data.get("elevation") or [],
            rivers=data.get("rivers") or [],
        )
        return world, data["snapshot_checksum"]
    world = generate_world(WorldRecipe(seed="wasteland-atlas-v1", config=WorldConfig()))
    return world, snapshot_checksum(world)


def _shaded(world) -> list[tuple[int, int, int]]:
    width, height, elevation = (
        world.width,
        world.height,
        world.elevation,
    )

    def at(x: int, y: int) -> int:
        return elevation[min(height - 1, max(0, y)) * width + min(width - 1, max(0, x))]

    colours = []
    for i, terrain in enumerate(world.terrain):
        x, y = i % width, i // width
        shade = 1.0
        if elevation:
            facing = at(x + 1, y) - at(x - 1, y) + at(x, y + 1) - at(x, y - 1)
            shade = min(1.4, max(0.6, 1 + facing * RELIEF_GAIN))
        colours.append(
            tuple(min(255, round(c * shade)) for c in GUIDE_COLOURS[terrain])
        )
    return colours


def _ribbon(
    points: list[tuple[float, float]], widths: list[float], scale: float
) -> list[tuple[float, float]]:
    """A course's outline in pixels: the left bank downstream, the right bank back (as atlasProjection.riverRibbon)."""
    left, right = [], []
    for i, (x, y) in enumerate(points):
        (ax, ay), (bx, by) = points[max(0, i - 1)], points[min(len(points) - 1, i + 1)]
        length = math.hypot(bx - ax, by - ay) or 1.0
        nx, ny = (by - ay) / length * widths[i] / 2, -(bx - ax) / length * widths[i] / 2
        left.append(((x + nx) * scale, (y + ny) * scale))
        right.append(((x - nx) * scale, (y - ny) * scale))
    return left + right[::-1]


def guide(out: Path, size: int, snapshot: Path | None) -> None:
    world, checksum = _world(snapshot)
    width, height = world.width, world.height
    grid = Image.new("RGB", (width, height))
    grid.putdata(_shaded(world))
    image = grid.resize((size, size), Image.Resampling.NEAREST)
    draw = ImageDraw.Draw(image)
    # The atlas's own river geometry (heightmap.river_courses), so a painted plate matches it bend for bend.
    courses = heightmap.river_courses(
        world.rivers, world.terrain, world.elevation, width, height
    )
    for points, widths in courses:
        draw.polygon(_ribbon(points, widths, size / 100), fill=RIVER_COLOUR)
    image.save(out)
    print(
        f"guide for world {checksum}: {out} ({size}px, {width}x{height} cells, {len(world.rivers)} rivers)"
    )


def check(plate_path: Path, write: Path | None, snapshot: Path | None) -> int:
    world, checksum = _world(snapshot)
    width, height = world.width, world.height
    cells = list(
        Image.open(plate_path)
        .convert("RGB")
        .resize((width, height), Image.Resampling.BOX)
        .get_flattened_data()
    )
    biomes = [b for b in GUIDE_COLOURS if b in world.terrain]
    means = {}
    for biome in biomes:
        own = [c for c, t in zip(cells, world.terrain, strict=True) if t == biome]
        means[biome] = tuple(
            sum(channel) / len(own) for channel in zip(*own, strict=True)
        )
    painted = [min(means, key=lambda b, c=c: math.dist(c, means[b])) for c in cells]
    hits = [p == t for p, t in zip(painted, world.terrain, strict=True)]
    agreement = sum(hits) / len(hits)
    print(
        f"world {checksum}: {agreement:.1%} of cells agree (need {MIN_AGREEMENT:.0%})"
    )
    recall = {}
    for biome in biomes:
        own = [h for h, t in zip(hits, world.terrain, strict=True) if t == biome]
        recall[biome] = sum(own) / len(own)
        print(f"  {biome:10} {recall[biome]:.1%} of {len(own)} cells")
    stray_water = sum(
        p == "water" and t != "water"
        for p, t in zip(painted, world.terrain, strict=True)
    )
    print(f"  water painted on land: {stray_water} cells")
    ok = (
        agreement >= MIN_AGREEMENT
        and recall["water"] >= MIN_WATER_RECALL
        and stray_water <= 5
    )
    if not ok:
        print("REJECTED: the plate drifts from the world")
        return 1
    if write is not None:
        target = write / f"plate-{checksum}.webp"
        Image.open(plate_path).convert("RGB").resize(
            (PLATE_SIZE, PLATE_SIZE), Image.Resampling.LANCZOS
        ).save(target, "WEBP", quality=82, method=6)
        print(f"wrote {target} ({target.stat().st_size // 1024} KiB)")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    sub = parser.add_subparsers(dest="command", required=True)
    g = sub.add_parser("guide", help="export the biome guide")
    g.add_argument("out", type=Path)
    g.add_argument("--size", type=int, default=1024)
    g.add_argument(
        "--world",
        type=Path,
        help="a stored snapshot (GET /api/v1/map/world) instead of world v1",
    )
    c = sub.add_parser("check", help="check a painted plate against the world")
    c.add_argument("plate", type=Path)
    c.add_argument(
        "--write",
        type=Path,
        help="on success, write plate-<checksum>.webp into this folder",
    )
    c.add_argument(
        "--world",
        type=Path,
        help="a stored snapshot (GET /api/v1/map/world) instead of world v1",
    )
    args = parser.parse_args()
    if args.command == "guide":
        guide(args.out, args.size, args.world)
        return 0
    return check(args.plate, args.write, args.world)


if __name__ == "__main__":
    raise SystemExit(main())
