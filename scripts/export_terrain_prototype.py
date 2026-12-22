"""Export the blueprint terrain prototype fixture for the dev 3D viewer.

Run from the repository root:
    uv run --project backend python scripts/export_terrain_prototype.py

The generator module is loaded directly so this tooling does not require a live
backend environment (POSTGRES_* etc.) just to draw the prototype world.
"""

from __future__ import annotations

import argparse
import base64
import importlib.util
import json
import sys
from dataclasses import replace
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
GENERATOR = BACKEND / "app" / "services" / "map" / "blueprint_terrain.py"
DEFAULT_BLUEPRINT = BACKEND / "app" / "data" / "atlas" / "prototype.json"
DEFAULT_OUT = (
    ROOT / "frontend" / "src" / "modules" / "map" / "dev" / "terrainAtlasFixture.json"
)


def _load_generator() -> Any:
    spec = importlib.util.spec_from_file_location("blueprint_terrain", GENERATOR)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load generator from {GENERATOR}")
    module = importlib.util.module_from_spec(spec)
    # dataclasses resolve annotations through sys.modules on Python 3.14
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def _b64_bytes(values: bytes) -> str:
    return base64.b64encode(values).decode("ascii")


def _points(points: tuple[tuple[float, float], ...]) -> list[list[float]]:
    return [[round(x, 2), round(y, 2)] for x, y in points]


def build_fixture(blueprint_path: Path, *, seed: str | None = None) -> dict[str, Any]:
    """Generate a terrain fixture JSON object from a blueprint file."""
    generator = _load_generator()
    blueprint = generator.load_blueprint(blueprint_path)
    if seed is not None:
        blueprint = replace(blueprint, seed=seed)
    world = generator.generate_terrain(blueprint)
    width = blueprint.width
    height = blueprint.height

    elevation_bytes = bytes(
        max(0, min(255, round(value * 255))) for value in world.elevation
    )
    water_bytes = bytes(
        0 if level <= 0.0 else max(1, min(255, round(level * 255)))
        for level in world.water_level
    )
    biome_bytes = bytes(world.biome)

    places_by_id = {place.blueprint.id: place for place in world.places}
    regions = []
    for region in blueprint.regions:
        summary = world.region_summaries.get(region.id)
        regions.append(
            {
                "id": region.id,
                "name": region.name,
                "subtitle": region.subtitle,
                "lore": region.lore,
                "label": [round(region.label[0], 2), round(region.label[1], 2)],
                "polygon": [[round(x, 2), round(y, 2)] for x, y in region.polygon],
                "meanElevation": round(summary.mean_elevation, 3) if summary else 0.0,
                "biomeShares": (
                    {
                        name: round(share, 3)
                        for name, share in sorted(
                            summary.biome_shares.items(), key=lambda item: -item[1]
                        )
                        if share >= 0.01
                    }
                    if summary
                    else {}
                ),
            }
        )

    population = world.stats["population"]
    network = world.stats["network"]
    places = []
    for generated in places_by_id.values():
        place = generated.blueprint
        places.append(
            {
                "id": place.id,
                "name": place.name,
                "regionId": generated.region_id,
                "x": round(generated.x, 2),
                "y": round(generated.y, 2),
                "elevation": round(generated.elevation, 3),
                "biome": generated.biome,
                "category": place.category,
                "family": place.family,
                "icon": place.icon,
                "status": place.status,
                "description": place.description,
                "home": place.home,
                "raidable": place.raidable,
                "collectible": place.collectible,
                "role": place.role,
            }
        )

    return {
        "version": blueprint.version,
        "seed": blueprint.seed,
        "title": blueprint.title,
        "width": width,
        "height": height,
        "seaLevel": blueprint.sea_level,
        "checksum": world.checksum,
        "placementChecksum": world.placement_checksum,
        "population": {
            "totalPlaces": population["total"],
            "byRole": population["by_role"],
            "byRegion": population["by_region"],
            "quotasMet": population["quotas_met"],
            "deficits": population["deficits"],
            "spacingViolations": population["spacing_violations"],
            "minSpacing": population["min_spacing"],
            "invalidPlacements": population["invalid_placements"],
            "inhabitedTotal": population["inhabited_total"],
            "inhabitedConnected": population["inhabited_connected"],
            "generatedPlaces": population["generated_places"],
            "relaxedPlacements": population["relaxed_placements"],
            "earlyDiscoveries": population["early_discoveries"],
            "rivalCount": population["rival_count"],
            "nearestRivalDistance": population["nearest_rival_distance"],
            "majorTownsWithoutHome": population["major_towns_without_home"],
            "tidewaterToBazaar": population["tidewater_to_bazaar"],
        },
        "network": {
            "logicalLinks": network["logical_links"],
            "authoredLinks": network["authored_links"],
            "backboneLinks": network["backbone_links"],
            "loopLinks": network["loop_links"],
            "connectorLinks": network["connector_links"],
            "corridorLinks": network["corridor_links"],
            "secondaryConnectorCount": network["secondary_connector_count"],
            "trailLinks": network["trail_links"],
            "roadClasses": network["road_classes"],
            "roadLengthByClass": network["road_length_by_class"],
            "uniqueRoadLength": network["unique_road_length"],
            "shortSegmentCount": network["short_segment_count"],
            "shortJunctionEdgeCount": network["short_junction_edge_count"],
            "requiredCorridorsConnected": network["required_corridors_connected"],
            "corridorDistances": network["corridor_distances"],
            "maximumSettlementDetour": network["maximum_settlement_detour"],
            "majorTowns": network["major_towns"],
            "loopPairs": network["loop_pairs"],
            "segments": network["segments"],
            "junctions": network["junctions"],
        },
        "biomes": list(blueprint.biomes),
        "elevation": _b64_bytes(elevation_bytes),
        "water": _b64_bytes(water_bytes),
        "biome": _b64_bytes(biome_bytes),
        "regions": regions,
        "places": places,
        "junctions": [
            {"id": junction_id, "x": round(x, 2), "y": round(y, 2)}
            for junction_id, (x, y) in world.junctions
        ],
        "rivers": [
            {"width": round(river.width, 3), "points": _points(river.points)}
            for river in world.rivers
        ],
        "roads": [
            {
                "id": road.id,
                "kind": road.kind,
                "roadClass": road.road_class,
                "corridorIds": list(road.corridors),
                "from": road.from_id,
                "to": road.to_id,
                "length": round(road.length, 2),
                "points": _points(road.points),
                "bridges": [_points(bridge) for bridge in road.bridges],
                "tunnels": [_points(tunnel) for tunnel in road.tunnels],
            }
            for road in world.roads
        ],
        "rails": [
            {
                "id": rail.id,
                "kind": rail.kind,
                "roadClass": rail.road_class,
                "from": rail.from_id,
                "to": rail.to_id,
                "length": round(rail.length, 2),
                "points": _points(rail.points),
                "bridges": [_points(bridge) for bridge in rail.bridges],
                "tunnels": [_points(tunnel) for tunnel in rail.tunnels],
            }
            for rail in world.rails
        ],
        "stats": {
            "landCells": world.stats["land_cells"],
            "waterCells": world.stats["water_cells"],
            "riverLines": world.stats["river_lines"],
            "riverPoints": world.stats["river_points"],
        },
    }


def main() -> None:
    """CLI entry point for writing the frontend dev fixture."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--blueprint", type=Path, default=DEFAULT_BLUEPRINT)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--seed", help="Override the blueprint seed for this export")
    parser.add_argument(
        "--stdout", action="store_true", help="Stream JSON without writing a fixture"
    )
    args = parser.parse_args()
    fixture = build_fixture(args.blueprint, seed=args.seed)
    if args.stdout:
        json.dump(fixture, sys.stdout, separators=(",", ":"))
        return
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(
        json.dumps(fixture, separators=(",", ":"), ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    size_kb = args.out.stat().st_size / 1024
    label = args.out.relative_to(ROOT) if args.out.is_relative_to(ROOT) else args.out
    sys.stdout.write(
        f"Wrote {label} ({size_kb:.1f} KiB): "
        f"{len(fixture['regions'])} regions, {len(fixture['places'])} places, "
        f"{len(fixture['rivers'])} rivers, {len(fixture['roads'])} roads, {len(fixture['rails'])} rails\n"
    )


if __name__ == "__main__":
    main()
