"""Export the blueprint terrain prototype fixture for the dev 3D viewer.

Run from the repository root:
    uv run --project packages/terrain-atlas python scripts/export_terrain_prototype.py

Grow the world past the atlas, one chunk per --add, in order (the atlas covers 0,0 to 2,2):
    ... --add 3,1 --add=3,2:glass-crater --add=-1,0 --out /tmp/grown.json

The standalone terrain-atlas package provides the generator, so this tooling
does not require a live backend environment (POSTGRES_* etc.) just to draw the
prototype world.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import pickle
import re
import sys
from dataclasses import replace
from pathlib import Path
from typing import Any

from terrain_atlas import _core, chunks, generator
from terrain_atlas.game import game_world

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_BLUEPRINT = generator.PROTOTYPE_BLUEPRINT
DEFAULT_OUT = (
    ROOT / "frontend" / "src" / "modules" / "map" / "dev" / "terrainAtlasFixture.json"
)


def _b64_bytes(values: bytes) -> str:
    return base64.b64encode(values).decode("ascii")


def _points(points: tuple[tuple[float, float], ...]) -> list[list[float]]:
    return [[round(x, 2), round(y, 2)] for x, y in points]


def _layers(elevation: list[float], water: list[float], biome: bytes) -> dict[str, str]:
    return {
        "elevation": _b64_bytes(
            bytes(max(0, min(255, round(value * 255))) for value in elevation)
        ),
        "water": _b64_bytes(
            bytes(
                0 if level <= 0.0 else max(1, min(255, round(level * 255)))
                for level in water
            )
        ),
        "biome": _b64_bytes(biome),
    }


def _region(
    region: generator.RegionBlueprint, mean_elevation: float, shares: dict[str, float]
) -> dict[str, Any]:
    return {
        "id": region.id,
        "name": region.name,
        "subtitle": region.subtitle,
        "lore": region.lore,
        "label": [round(region.label[0], 2), round(region.label[1], 2)],
        "polygon": _points(region.polygon),
        "meanElevation": round(mean_elevation, 3),
        "biomeShares": {
            name: round(share, 3)
            for name, share in sorted(shares.items(), key=lambda item: -item[1])
            if share >= 0.01
        },
    }


def _place(generated: generator.GeneratedPlace) -> dict[str, Any]:
    place = generated.blueprint
    return {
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


def _route(route: generator.RouteLine) -> dict[str, Any]:
    corridors = {} if route.kind == "rail" else {"corridorIds": list(route.corridors)}
    return {
        "id": route.id,
        "kind": route.kind,
        "roadClass": route.road_class,
        **corridors,
        "from": route.from_id,
        "to": route.to_id,
        "length": round(route.length, 2),
        "points": _points(route.points),
        "bridges": [_points(bridge) for bridge in route.bridges],
        "tunnels": [_points(tunnel) for tunnel in route.tunnels],
    }


def build_fixture(blueprint_path: Path, *, seed: str | None = None) -> dict[str, Any]:
    """Generate a terrain fixture JSON object from a blueprint file."""
    blueprint = generator.load_blueprint(blueprint_path)
    if seed is not None:
        blueprint = replace(blueprint, seed=seed)
    world = generator.generate_terrain(blueprint)
    width = blueprint.width
    height = blueprint.height

    places_by_id = {place.blueprint.id: place for place in world.places}
    regions = []
    for region in blueprint.regions:
        summary = world.region_summaries.get(region.id)
        regions.append(
            _region(
                region,
                summary.mean_elevation if summary else 0.0,
                summary.biome_shares if summary else {},
            )
        )

    population = world.stats["population"]
    network = world.stats["network"]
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
        **_layers(world.elevation, world.water_level, bytes(world.biome)),
        "regions": regions,
        "places": [_place(place) for place in places_by_id.values()],
        "junctions": [
            {"id": junction_id, "x": round(x, 2), "y": round(y, 2)}
            for junction_id, (x, y) in world.junctions
        ],
        "rivers": [
            {"width": round(river.width, 3), "points": _points(river.points)}
            for river in world.rivers
        ],
        "roads": [_route(road) for road in world.roads],
        "rails": [_route(rail) for rail in world.rails],
        "stats": {
            "landCells": world.stats["land_cells"],
            "waterCells": world.stats["water_cells"],
            "riverLines": world.stats["river_lines"],
            "riverPoints": world.stats["river_points"],
        },
    }


def _moved(world: chunks.ChunkWorld, dx: float, dy: float) -> chunks.ChunkWorld:
    """The same vector features measured from the top-left corner of the grown map."""

    def shift(points: tuple[generator.Point, ...]) -> tuple[generator.Point, ...]:
        return tuple((x + dx, y + dy) for x, y in points)

    def route(line: generator.RouteLine) -> generator.RouteLine:
        return replace(
            line,
            points=shift(line.points),
            bridges=tuple(map(shift, line.bridges)),
            tunnels=tuple(map(shift, line.tunnels)),
        )

    return replace(
        world,
        places=[
            replace(place, x=place.x + dx, y=place.y + dy) for place in world.places
        ],
        roads=[route(line) for line in world.roads],
        rails=[route(line) for line in world.rails],
        rivers=[replace(river, points=shift(river.points)) for river in world.rivers],
        junctions=[(node, shift((point,))[0]) for node, point in world.junctions],
        craters=[
            (region_id, shift((point,))[0], crater)
            for region_id, point, crater in world.craters
        ],
        regions={
            key: replace(
                region, polygon=shift(region.polygon), label=shift((region.label,))[0]
            )
            for key, region in world.regions.items()
        },
    )


def _code_version() -> str:
    source = Path(generator.__file__).parent
    digest = hashlib.blake2b(digest_size=8)
    compiled = Path(_core.__file__)
    for path in sorted([*source.glob("*.py"), *source.glob("data/*.json"), compiled]):
        digest.update(path.read_bytes())
    return digest.hexdigest()


def _grow(
    blueprint: generator.TerrainBlueprint, additions: list[str], cache: Path | None
) -> chunks.ChunkWorld:
    """Replay the additions, continuing from the longest prefix found in the cache."""

    version = cache and _code_version()

    def cached(count: int) -> Path | None:
        recipe = repr((version, blueprint, additions[:count])).encode()
        return (
            cache
            and cache / f"{hashlib.blake2b(recipe, digest_size=16).hexdigest()}.pickle"
        )

    done = next(
        (
            k
            for k in range(len(additions), -1, -1)
            if (path := cached(k)) and path.exists()
        ),
        None,
    )
    if done is None:
        done = 0
        world = chunks.from_atlas(generator.generate_terrain(blueprint))
    else:
        world = pickle.loads(cached(done).read_bytes())  # written below, by this script
    for count in range(done, len(additions) + 1):
        if count > done:
            position, _, theme = additions[count - 1].partition(":")
            cx, cy = map(int, position.split(","))
            chunks.add_chunk(world, cx, cy, theme or None)
        if path := cached(count):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(pickle.dumps(world))
    return world


def build_grown_fixture(
    blueprint: generator.TerrainBlueprint,
    additions: list[str],
    cache: Path | None = None,
) -> dict[str, Any]:
    """Generate a world with extra chunks, in the fixture format plus its size and chunk list."""
    grown = _grow(blueprint, additions, cache)
    whole = chunks.compose(grown)
    left, top = whole["origin"]
    world = _moved(grown, -left, -top)
    names = blueprint.biomes
    cells: dict[str, list[tuple[float, int]]] = {key: [] for key in world.regions}
    for chunk in world.chunks.values():
        for region_id, height, biome in zip(
            chunk.region_ids, chunk.elevation, chunk.biome, strict=True
        ):
            cells[region_id].append((height, biome))
    layers = _layers(whole["elevation"], whole["water"], bytes(whole["biome"]))
    wet = sum(level > 0 for level in whole["water"])
    return {
        "version": blueprint.version,
        "seed": blueprint.seed,
        "title": blueprint.title,
        "width": whole["cells"],
        "height": whole["cells"],
        "size": round(whole["size"], 3),
        "origin": [round(left, 3), round(top, 3)],
        "chunks": [
            {"x": x, "y": y, "theme": world.themes.get((x, y))} for x, y in world.chunks
        ],
        "expansions": additions,
        "seaLevel": blueprint.sea_level,
        "checksum": hashlib.blake2b(
            "".join([*layers.values(), repr(sorted(world.chunks))]).encode(),
            digest_size=12,
        ).hexdigest(),
        "placementChecksum": generator._placement_checksum(
            grown.places, grown.roads, grown.rails
        ),
        "biomes": list(names),
        **layers,
        "regions": [
            _region(
                region,
                sum(height for height, _ in cells[key]) / len(cells[key]),
                {
                    name: sum(b == i for _, b in cells[key]) / len(cells[key])
                    for i, name in enumerate(names)
                },
            )
            for key, region in world.regions.items()
            if cells[key]
        ],
        "places": [_place(place) for place in world.places],
        "hazards": [
            {"id": f"blast-{region_id}", "x": round(x, 2), "y": round(y, 2)}
            | {"radius": crater.radius * 1.6, "strength": crater.strength}
            for region_id, (x, y), crater in world.craters
        ],
        "junctions": [
            {"id": node, "x": round(x, 2), "y": round(y, 2)}
            for node, (x, y) in world.junctions
        ],
        "rivers": [
            {"width": round(river.width, 3), "points": _points(river.points)}
            for river in world.rivers
        ],
        "roads": [_route(road) for road in world.roads],
        "rails": [_route(rail) for rail in world.rails],
        "stats": {
            "landCells": len(world.chunks) * world.cells**2 - wet,
            "waterCells": wet,
            "riverLines": len(world.rivers),
            "riverPoints": sum(len(river.points) for river in world.rivers),
        },
    }


def _addition(value: str) -> str:
    if not re.fullmatch(r"-?\d{1,3},-?\d{1,3}(:[a-z-]+)?", value):
        raise argparse.ArgumentTypeError("expected X,Y or X,Y:theme")
    return value


def main() -> None:
    """CLI entry point for writing the frontend dev fixture."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--blueprint", type=Path, default=DEFAULT_BLUEPRINT)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--seed", help="Override the blueprint seed for this export")
    parser.add_argument(
        "--stdout", action="store_true", help="Stream JSON without writing a fixture"
    )
    parser.add_argument(
        "--game-map",
        type=Path,
        help="Write the map data the game imports (fo-cli backfill import-world) here instead",
    )
    parser.add_argument(
        "--add",
        type=_addition,
        action="append",
        default=[],
        help="Add a chunk: X,Y or X,Y:theme (repeatable)",
    )
    parser.add_argument(
        "--cache",
        type=Path,
        help="Keep intermediate grown worlds here, so adding one more is quick",
    )
    args = parser.parse_args()
    if args.add:
        blueprint = generator.load_blueprint(args.blueprint)
        if args.seed is not None:
            blueprint = replace(blueprint, seed=args.seed)
        fixture = build_grown_fixture(blueprint, args.add, args.cache)
    else:
        fixture = build_fixture(args.blueprint, seed=args.seed)
    if args.game_map:
        args.game_map.write_text(json.dumps(game_world(fixture)), encoding="utf-8")
        return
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
