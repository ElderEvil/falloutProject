"""Generate the same worlds with the Python generator and with the PyO3 kernels, and compare them.

    uv run --no-project --python 3.14 --with ./experiments/terrain-pyo3 \
        python experiments/terrain-pyo3/compare.py [--runs N] [--seed S ...] [--kernels erosion|all]
"""

from __future__ import annotations

import argparse
import importlib.util
import sys
import time
from dataclasses import fields, replace
from pathlib import Path

import terrain_native

GENERATOR = (
    Path(__file__).resolve().parents[2]
    / "backend/app/services/map/blueprint_terrain.py"
)
FIELDS = ("base_height", "relief", "ridge", "moisture", "temperature")


def load_generator(name: str):
    spec = importlib.util.spec_from_file_location(name, GENERATOR)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def install(gen, kernels: str) -> None:
    """Swap the generator's hot functions for the native ones, keeping their signatures."""
    python_noise = gen.ValueNoise

    def erosion(elevation, blueprint) -> None:
        cfg = blueprint.erosion
        if cfg.droplets_per_cell <= 0 or cfg.steps <= 0:
            return
        elevation[:] = terrain_native.hydraulic_erosion(
            elevation,
            blueprint.width,
            blueprint.height,
            max(1, int(blueprint.width * blueprint.height * cfg.droplets_per_cell)),
            cfg,
            gen._erosion_brush(cfg.radius),
            gen._rng(blueprint.seed, "erosion").getstate()[1],
        )

    gen._hydraulic_erosion = erosion
    if kernels == "erosion":
        return

    def base_height_field(blueprint):
        noise = python_noise(blueprint.seed)
        regions = [
            (region.polygon, [getattr(region, name) for name in FIELDS])
            for region in blueprint.regions
        ]
        elevation, blended, primary = terrain_native.base_height_field(
            blueprint.width,
            blueprint.height,
            regions,
            bytes(noise._perm),
            noise._values,
        )
        return elevation, dict(zip(FIELDS, blended, strict=True)), primary

    def box_blur(grid, width, height, radius, passes) -> None:
        grid[:] = terrain_native.box_blur(grid, width, height, radius, passes)

    def value_noise(seed):
        noise = python_noise(seed)
        return terrain_native.ValueNoise(bytes(noise._perm), noise._values)

    def astar(
        *,
        slope_factor=None,
        water_factor=None,
        water_mask,
        tunnel_mask,
        road_corridor=None,
        avoid_mask=None,
        corridor_factor=0.68,
        avoid_penalty=4.0,
        allow_tunnels=True,
        rail,
        **grid,
    ):
        return terrain_native.astar(
            **grid,
            rail=rail,
            water_mask=bytes(water_mask),
            tunnel_mask=bytes(tunnel_mask),
            road_corridor=None if road_corridor is None else bytes(road_corridor),
            avoid_mask=None if avoid_mask is None else bytes(avoid_mask),
            slope_factor=slope_factor
            if slope_factor is not None
            else (3000.0 if rail else 900.0),
            water_factor=water_factor
            if water_factor is not None
            else (45.0 if rail else 13.0),
            corridor_factor=corridor_factor,
            avoid_penalty=avoid_penalty,
            allow_tunnels=allow_tunnels,
        )

    gen._base_height_field = base_height_field
    gen._box_blur = box_blur
    gen.ValueNoise = value_noise
    gen._fill_depressions = terrain_native.fill_depressions
    gen._astar = astar


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--runs", type=int, default=1)
    parser.add_argument("--seed", action="append")
    parser.add_argument("--kernels", choices=["erosion", "all"], default="all")
    args = parser.parse_args()
    python, native = load_generator("terrain_python"), load_generator("terrain_pyo3")
    install(native, args.kernels)
    seeds = args.seed or [python.load_blueprint().seed]
    failed = False
    for seed in seeds:
        worlds, times = [], []
        for gen in (python, native):
            blueprint = replace(gen.load_blueprint(), seed=seed)
            samples = []
            for _ in range(args.runs):
                start = time.perf_counter()
                world = gen.generate_terrain(blueprint)
                samples.append(time.perf_counter() - start)
            worlds.append(world)
            times.append(sorted(samples)[len(samples) // 2])
        # repr: the two module copies define distinct dataclasses, and repr round-trips floats exactly.
        differ = [
            f.name
            for f in fields(worlds[0])
            if repr(getattr(worlds[0], f.name)) != repr(getattr(worlds[1], f.name))
        ]
        failed |= bool(differ)
        verdict = f"DIFFERS in {differ}" if differ else "identical"
        print(
            f"{seed[:24]:24} python {times[0]:6.2f}s  pyo3 {times[1]:6.2f}s  {times[0] / times[1]:5.1f}x  {verdict}",
            flush=True,
        )
    sys.exit(failed)


if __name__ == "__main__":
    main()
