"""Export the biome guide an illustrated map plate is painted from, and check a painted plate against the world.

The plate is art: an image model paints it from the guide, so it can drift. `check` downsamples the plate to the
world grid, learns each biome's painted colour from the cells the grid says are that biome, and reclassifies every
cell by nearest colour. A plate passes when most cells and nearly all water land where the world has them.

    uv run --project backend python scripts/world_plate.py guide out/guide.png
    uv run --project backend python scripts/world_plate.py check painted.png [--write frontend/src/assets/map/]
"""

from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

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
    "water": (90, 115, 130),
}
MIN_AGREEMENT = 0.85
MIN_WATER_RECALL = 0.8
PLATE_SIZE = 2048


def _world():
    world = generate_world(WorldRecipe(seed="wasteland-atlas-v1", config=WorldConfig()))
    return world, snapshot_checksum(world)


def guide(out: Path, size: int) -> None:
    world, checksum = _world()
    width, height = world.width, world.height
    grid = Image.new("RGB", (width, height))
    grid.putdata([GUIDE_COLOURS[t] for t in world.terrain])
    grid.resize((size, size), Image.Resampling.NEAREST).save(out)
    print(f"guide for world {checksum}: {out} ({size}px, {width}x{height} cells)")


def check(plate_path: Path, write: Path | None) -> int:
    world, checksum = _world()
    width, height = world.width, world.height
    cells = list(
        Image.open(plate_path)
        .convert("RGB")
        .resize((width, height), Image.Resampling.BOX)
        .get_flattened_data()
    )
    means = {}
    for biome in GUIDE_COLOURS:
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
    for biome in GUIDE_COLOURS:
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
    c = sub.add_parser("check", help="check a painted plate against the world")
    c.add_argument("plate", type=Path)
    c.add_argument(
        "--write",
        type=Path,
        help="on success, write plate-<checksum>.webp into this folder",
    )
    args = parser.parse_args()
    if args.command == "guide":
        guide(args.out, args.size)
        return 0
    return check(args.plate, args.write)


if __name__ == "__main__":
    raise SystemExit(main())
