"""Run the real map generator with its erosion step swapped for a native binary.

    python3.14 experiments/blood-terrain/bridge.py [--runs N] [--seed S ...] [--dump FILE]

Compares every field of the generated world against the pure-Python generator. Nothing in
`backend/` imports this.
"""

from __future__ import annotations

import argparse
import importlib.util
import struct
import subprocess
import sys
import time
from array import array
from dataclasses import fields, replace
from pathlib import Path

HERE = Path(__file__).resolve().parent
GENERATOR = HERE.parents[1] / "backend/app/services/map/blueprint_terrain.py"
BINARIES = {"blood": HERE / "build/erosion-blood", "c": HERE / "build/erosion-c"}


def load_generator():
    spec = importlib.util.spec_from_file_location("blueprint_terrain", GENERATOR)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def pack_job(gen, elevation, blueprint) -> bytes:
    cfg = blueprint.erosion
    state = gen._rng(blueprint.seed, "erosion").getstate()[1]
    droplets = max(1, int(blueprint.width * blueprint.height * cfg.droplets_per_cell))
    brush = gen._erosion_brush(cfg.radius)
    parts = [
        struct.pack("<4Q", blueprint.width, blueprint.height, droplets, cfg.steps),
        struct.pack(
            "<6d",
            cfg.inertia,
            cfg.capacity,
            cfg.erode_speed,
            cfg.deposit_speed,
            cfg.evaporate,
            cfg.gravity,
        ),
        struct.pack("<625Q", *state),
        struct.pack("<Q", len(brush)),
        *(struct.pack("<qqd", *stamp) for stamp in brush),
        array("d", elevation).tobytes(),
    ]
    return b"".join(parts)


def native_erosion(gen, binary: Path, timings: list[float]):
    def erode(elevation, blueprint) -> None:
        if blueprint.erosion.droplets_per_cell <= 0 or blueprint.erosion.steps <= 0:
            return
        start = time.perf_counter()
        done = subprocess.run(
            [binary],
            input=pack_job(gen, elevation, blueprint),
            capture_output=True,
            check=True,
        )
        out = array("d")
        out.frombytes(done.stdout)
        if len(out) != len(elevation):
            raise RuntimeError(
                f"{binary.name} returned {len(out)} cells, expected {len(elevation)}"
            )
        elevation[:] = out
        timings.append(time.perf_counter() - start)

    return erode


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--runs", type=int, default=1)
    parser.add_argument(
        "--seed", action="append", help="extra seeds besides the blueprint's own"
    )
    parser.add_argument("--dump", type=Path, help="write the erosion job here and exit")
    args = parser.parse_args()
    gen = load_generator()
    python_erosion = gen._hydraulic_erosion
    base = gen.load_blueprint()

    if args.dump:

        def dump(elevation, blueprint):
            args.dump.write_bytes(pack_job(gen, elevation, blueprint))
            raise SystemExit

        gen._hydraulic_erosion = dump
        gen.generate_terrain(base)

    def timed_python(times):
        def erode(elevation, blueprint):
            start = time.perf_counter()
            python_erosion(elevation, blueprint)
            times.append(time.perf_counter() - start)

        return erode

    failed = False
    for seed in [base.seed, *(args.seed or [])]:
        blueprint = replace(base, seed=seed)
        reference = None
        for name in ["python", *BINARIES]:
            erosion: list[float] = []
            gen._hydraulic_erosion = (
                timed_python(erosion)
                if name == "python"
                else native_erosion(gen, BINARIES[name], erosion)
            )
            totals = []
            for _ in range(args.runs):
                start = time.perf_counter()
                try:
                    world = gen.generate_terrain(blueprint)
                except ValueError as error:
                    world = error
                totals.append(time.perf_counter() - start)
            reference = world if name == "python" else reference
            if isinstance(reference, Exception):
                verdict = f"raises: {world}"[:60]
                same = str(world) == str(reference)
            else:
                differ = [
                    f.name
                    for f in fields(world)
                    if getattr(world, f.name) != getattr(reference, f.name)
                ]
                verdict = "identical" if not differ else f"DIFFERS in {differ}"
                same = not differ
            failed |= not same
            print(
                f"{seed[:24]:24} {name:7} map {min(totals):6.2f}s  erosion {min(erosion):7.3f}s  {verdict}",
                flush=True,
            )
    sys.exit(failed)


if __name__ == "__main__":
    main()
