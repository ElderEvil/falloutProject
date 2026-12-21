"""Validate the blueprint terrain prototype across several deterministic seeds.

Run from the repository root:
    uv run --project backend python scripts/validate_terrain_prototype.py
    uv run --project backend python scripts/validate_terrain_prototype.py --size 96 --seeds seed-a,seed-b

The script loads the generator directly so no backend environment is required. It
checks population quotas, spacing/buildability constraints, road connectivity,
network shape and playtest balance signals for each seed, prints a summary and exits
non-zero if any seed fails.
"""

from __future__ import annotations

import argparse
import dataclasses
import importlib.util
import json
import sys
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
GENERATOR = BACKEND / "app" / "services" / "map" / "blueprint_terrain.py"
DEFAULT_BLUEPRINT = BACKEND / "app" / "data" / "atlas" / "prototype.json"


def _load_generator() -> Any:
    spec = importlib.util.spec_from_file_location(
        "blueprint_terrain_validation", GENERATOR
    )
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load generator from {GENERATOR}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def _validate_seed(
    generator: Any,
    blueprint: Any,
    seed: str,
    size: int,
    *,
    fast_erosion: bool,
) -> dict[str, Any]:
    erosion = blueprint.erosion
    if fast_erosion:
        erosion = dataclasses.replace(
            erosion, droplets_per_cell=0.18, steps=10, radius=1
        )
    grid_width = size if size > 0 else blueprint.width
    grid_height = size if size > 0 else blueprint.height
    candidate = dataclasses.replace(
        blueprint,
        seed=seed,
        width=grid_width,
        height=grid_height,
        erosion=erosion,
    )
    started = time.perf_counter()
    world = generator.generate_terrain(candidate)
    elapsed = time.perf_counter() - started
    population = world.stats["population"]
    network = world.stats["network"]
    checks = {
        "quotas": bool(population["quotas_met"]),
        "spacing": population["spacing_violations"] == 0,
        "placements": population["invalid_placements"] == 0,
        "population_total": population["total"] == 48,
        "connectivity": population["inhabited_connected"]
        == population["inhabited_total"],
        "network_links": 30 <= network["logical_links"] <= 42,
        "corridors": network["corridor_links"] >= 9,
        "corridors_connected": bool(network["required_corridors_connected"]),
        "corridor_east": network["corridor_distances"].get("H-3", 9999.0) <= 85.0,
        "highway_classes": 6 <= network["road_classes"]["highway"] <= 8,
        "regional_classes": 12 <= network["road_classes"]["regional"] <= 18,
        "local_classes": 12 <= network["road_classes"]["local"] <= 18,
        "backbone": network["backbone_links"] >= 2,
        "loops": 2 <= network["loop_links"] <= 4,
        "trails": network["trail_links"] >= 2,
        "secondary_links": network["secondary_connector_count"] >= 1,
        "junctions": network["junctions"] > 0,
        "short_junction_edges": network["short_junction_edge_count"] <= 5,
        "road_length": 430.0 <= network["unique_road_length"] <= 560.0,
        "detour": network["maximum_settlement_detour"] <= 3.0,
        "major_towns_without_home": bool(population["major_towns_without_home"]),
        "eastern_corridor": population["tidewater_to_bazaar"] <= 85.0,
        "starting_finds": population["early_discoveries"] >= 3,
        "rivals": population["rival_count"] >= 2,
        "hostile_distance": population["nearest_rival_distance"] > 15.0,
    }
    return {
        "seed": seed,
        "grid": [grid_width, grid_height],
        "seconds": round(elapsed, 2),
        "passed": all(checks.values()),
        "checks": checks,
        "terrain_checksum": world.checksum,
        "placement_checksum": world.placement_checksum,
        "population": {
            "quotas_met": population["quotas_met"],
            "deficits": population["deficits"],
            "spacing_violations": population["spacing_violations"],
            "invalid_placements": population["invalid_placements"],
            "inhabited": [
                population["inhabited_connected"],
                population["inhabited_total"],
            ],
            "early_discoveries": population["early_discoveries"],
            "rivals": population["rival_count"],
            "nearest_rival_distance": population["nearest_rival_distance"],
            "major_towns_without_home": population["major_towns_without_home"],
            "tidewater_to_bazaar": population["tidewater_to_bazaar"],
        },
        "network": {
            "logical_links": network["logical_links"],
            "corridor_links": network["corridor_links"],
            "secondary_connector_count": network["secondary_connector_count"],
            "backbone_links": network["backbone_links"],
            "loop_links": network["loop_links"],
            "trail_links": network["trail_links"],
            "road_classes": network["road_classes"],
            "unique_road_length": network["unique_road_length"],
            "short_segment_count": network["short_segment_count"],
            "short_junction_edge_count": network["short_junction_edge_count"],
            "required_corridors_connected": network["required_corridors_connected"],
            "corridor_distances": network["corridor_distances"],
            "maximum_settlement_detour": network["maximum_settlement_detour"],
            "segments": network["segments"],
            "junctions": network["junctions"],
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--blueprint", type=Path, default=DEFAULT_BLUEPRINT)
    parser.add_argument(
        "--seeds",
        default="",
        help="Comma-separated seeds; defaults to the blueprint seed plus two alternates.",
    )
    parser.add_argument(
        "--size",
        type=int,
        default=96,
        help="Square validation grid size; 0 uses the blueprint grid (slow but full fidelity).",
    )
    parser.add_argument(
        "--fast-erosion",
        action="store_true",
        help="Use the reduced erosion settings for quicker multi-seed sweeps.",
    )
    parser.add_argument(
        "--json", action="store_true", help="Print the full JSON report."
    )
    args = parser.parse_args()

    generator = _load_generator()
    blueprint = generator.load_blueprint(args.blueprint)
    seeds = (
        [seed.strip() for seed in args.seeds.split(",") if seed.strip()]
        if args.seeds
        else [blueprint.seed, "wasteland-blueprint-v2", "wasteland-blueprint-v3"]
    )
    reports = [
        _validate_seed(
            generator, blueprint, seed, args.size, fast_erosion=args.fast_erosion
        )
        for seed in seeds
    ]
    if args.json:
        sys.stdout.write(json.dumps(reports, indent=2) + "\n")
    else:
        for report in reports:
            status = "PASS" if report["passed"] else "FAIL"
            failed = [name for name, ok in report["checks"].items() if not ok]
            print(
                f"{status} {report['seed']:<24} {report['grid'][0]}x{report['grid'][1]} "
                f"{report['seconds']:>5.2f}s links={report['network']['logical_links']} "
                f"segments={report['network']['segments']} junctions={report['network']['junctions']} "
                f"finds={report['population']['early_discoveries']} "
                f"rivals={report['population']['rivals']} @{report['population']['nearest_rival_distance']}"
                + (f" failed={','.join(failed)}" if failed else "")
            )
    if not all(report["passed"] for report in reports):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
