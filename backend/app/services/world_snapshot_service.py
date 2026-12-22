"""Service: own the world snapshot lifecycle (generate explicitly once, read thereafter).

The map renders the persisted snapshot; reads never regenerate. Generation is a
development/seed operation, not a request path.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
from dataclasses import asdict
from typing import TYPE_CHECKING, cast

from sqlalchemy.exc import IntegrityError

from app.core.game_config import game_config
from app.crud.world_location import world_location as location_crud
from app.crud.world_snapshot import world_snapshot as snapshot_crud
from app.models.world_location import WorldLocation
from app.models.world_snapshot import WorldSnapshot
from app.schemas.world_snapshot import (
    RiverCourseRead,
    WorldRoadConnectionsResult,
    WorldRoadsRead,
    WorldSlotRead,
    WorldSnapshotRead,
)
from app.services.map.heightmap import river_courses, v2_anchors
from app.services.map.road_generation import ROAD_VERSION, RoadPlan, generate_roads, place_access_road, place_on_road
from app.services.map.world_generation import (
    WORLD_ID,
    GeneratedWorld,
    TerrainType,
    WorldConfig,
    WorldRecipe,
    _largest_traversable_component,
    generate_world,
    snapshot_checksum,
)
from app.utils.exceptions import ResourceConflictException, ValidationException, ensure_found

if TYPE_CHECKING:
    from sqlmodel.ext.asyncio.session import AsyncSession

logger = logging.getLogger(__name__)

LIVE_SEED = "wasteland-atlas-v1"


def active_version() -> int:
    """The generator version the game reads (``ATLAS_WORLD_VERSION``)."""
    return game_config.atlas.world_version


# Place groups a v2 world's highways join; every other seed place gets a country road.
MAJOR_GROUPS = frozenset({"city", "settlement", "vault_tec"})


def _road_role(place: WorldLocation) -> str:
    """How a v2 world's roads treat a registry place, recorded in its anchor id so roads rebuild from the row."""
    if place.source != "seed":
        return "place"
    return "hub" if place.group_key in MAJOR_GROUPS else "stop"


def road_plan(snapshot: WorldSnapshot) -> RoadPlan | None:
    """A v2 world's road brief from its own stored anchors and elevation; None for a v1 world."""
    if not snapshot.elevation:
        return None

    def points(role: str) -> list[tuple[float, float]]:
        return [(a["coord_x"], a["coord_y"]) for a in snapshot.anchors if a["id"].startswith(f"place:{role}:")]

    return RoadPlan(elevation=snapshot.elevation, hubs=points("hub"), stops=points("stop"))


class WorldSnapshotService:
    def __init__(self) -> None:
        self._geography: dict[int, WorldSnapshot] = {}

    async def geography(self, db_session: AsyncSession, generator_version: int) -> WorldSnapshot | None:
        """The immutable geography (terrain, config, slots) of a world version, for movement checks.

        Cached per process: the checksum fixes those fields per version, so a worker reads and parses
        the row once instead of on every exploration tick. The copy carries no roads, which
        ``connect_places`` edits in place; ``read`` serves them. An absent version is not remembered.
        """
        if (cached := self._geography.get(generator_version)) is not None:
            return cached
        snapshot = await snapshot_crud.get_version(db_session, world_id=WORLD_ID, generator_version=generator_version)
        if snapshot is None:
            return None
        copy = WorldSnapshot.model_validate(snapshot.model_dump(exclude={"roads"}))
        self._geography[generator_version] = copy
        return copy

    async def build(self, db_session: AsyncSession, generator_version: int) -> WorldSnapshot:
        """Build a later world version once, ahead of switching ``ATLAS_WORLD_VERSION`` to it.

        Its anchors are every vault slot and every registry place where it stands now, so the terrain keeps all of
        them on open, reachable land and nobody moves. Idempotent: an existing version is returned unchanged.
        Access spurs follow through ``connect_places``, which is idempotent too, so a failed run is simply rerun.
        """
        if generator_version < 2:
            raise ValidationException("Only a v2 or later world is built explicitly; v1 generates on first read")
        places = [
            (f"{_road_role(p)}:{p.id}", p.coord_x, p.coord_y) for p in await location_crud.list_registry(db_session)
        ]
        recipe = WorldRecipe(
            seed=LIVE_SEED, config=WorldConfig(), anchors=v2_anchors(places), generator_version=generator_version
        )
        snapshot = await self.get_or_generate(db_session, recipe)
        await self.connect_places(db_session, generator_version=generator_version)
        return snapshot

    async def connect_places(
        self, db_session: AsyncSession, *, refresh: bool = False, generator_version: int | None = None
    ) -> WorldRoadConnectionsResult:
        """Add public-place access roads atomically; preserve the existing network."""
        snapshot = await snapshot_crud.get_version(
            db_session, world_id=WORLD_ID, generator_version=generator_version or active_version(), for_update=True
        )
        if snapshot is None or snapshot.roads is None:
            raise ResourceConflictException("Generate the shared road network first")
        roads = WorldRoadsRead.model_validate(snapshot.roads)
        if roads.base_checksum != snapshot.snapshot_checksum:
            raise ResourceConflictException("Roads belong to a different terrain snapshot")
        if roads.version != ROAD_VERSION:
            raise ResourceConflictException(
                "Access roads require the current road recipe; upgrade the road layer first"
            )
        removed = 0
        if refresh:
            removed = sum(r.location_id is not None for r in roads.segments)
            roads.segments = [r for r in roads.segments if r.location_id is None]
        width, height = snapshot.config["width"], snapshot.config["height"]
        land = _largest_traversable_component(cast("list[TerrainType]", snapshot.terrain), width, height)
        vertices = {p for r in roads.segments if r.kind != "railroad" and r.location_id is None for p in r.points}
        connected = {r.location_id for r in roads.segments if r.location_id is not None}
        added = skipped = 0
        for place in await location_crud.get_public_road_places(db_session):
            if place.id in connected:
                continue
            origin = (place.coord_x, place.coord_y)
            if place_on_road(origin, vertices):
                # A spur this short grafts as a round-cap dot; the place already stands on the network.
                connected.add(place.id)
                continue
            access = place_access_road(
                terrain=snapshot.terrain,
                width=snapshot.config["width"],
                height=snapshot.config["height"],
                origin=origin,
                land=land,
                vertices=vertices,
                location_id=str(place.id),
            )
            if access is None:
                skipped += 1
                continue
            roads.segments.append(access)
            added += 1
        if added or removed:
            payload = roads.model_dump(mode="json", exclude={"checksum"}, exclude_none=True)
            roads.checksum = hashlib.blake2b(
                json.dumps(payload, sort_keys=True, separators=(",", ":")).encode(), digest_size=16
            ).hexdigest()
            snapshot.roads = roads.model_dump(mode="json", exclude_none=True)
            db_session.add(snapshot)
            await db_session.commit()
        return WorldRoadConnectionsResult(
            added=added, off_road=skipped, already_connected=len(connected), removed=removed
        )

    @staticmethod
    def _river_courses(snapshot: WorldSnapshot) -> list[RiverCourseRead] | None:
        """The drawn river shapes for the atlas and the plate guide; None on a world without rivers."""
        if not snapshot.rivers:
            return None
        width, height = snapshot.config["width"], snapshot.config["height"]
        courses = river_courses(snapshot.rivers, snapshot.terrain, snapshot.elevation or [], width, height)
        return [RiverCourseRead(points=points, widths=widths) for points, widths in courses]

    async def read(self, db_session: AsyncSession, generator_version: int | None = None) -> WorldSnapshotRead:
        """Read public cartography; never backfill an existing world during GET."""
        if generator_version is None:
            snapshot = await self.get_or_generate(db_session)
        else:
            snapshot = ensure_found(
                await snapshot_crud.get_version(db_session, world_id=WORLD_ID, generator_version=generator_version),
                WorldSnapshot,
                f"{WORLD_ID}:{generator_version}",
                identifier_type="world/version",
            )
        roads = WorldRoadsRead.model_validate(snapshot.roads) if snapshot.roads is not None else None
        if roads is not None and roads.base_checksum != snapshot.snapshot_checksum:
            raise ResourceConflictException("Roads belong to a different terrain snapshot")
        return WorldSnapshotRead(
            world_id=snapshot.world_id,
            generator_version=snapshot.generator_version,
            recipe_fingerprint=snapshot.recipe_fingerprint,
            snapshot_checksum=snapshot.snapshot_checksum,
            width=snapshot.config["width"],
            height=snapshot.config["height"],
            terrain=snapshot.terrain,
            slots=[WorldSlotRead(**slot) for slot in snapshot.slots],
            roads=roads,
            elevation=snapshot.elevation,
            rivers=snapshot.rivers,
            river_courses=self._river_courses(snapshot),
        )

    async def backfill_roads(
        self,
        db_session: AsyncSession,
        *,
        world_id: str = WORLD_ID,
        generator_version: int | None = None,
        expected_checksum: str | None = None,
        upgrade: bool = False,
    ) -> WorldSnapshot:
        """Own one locked, atomic road-payload write; existing geography is untouched."""
        generator_version = generator_version or active_version()
        snapshot = await snapshot_crud.get_version(
            db_session, world_id=world_id, generator_version=generator_version, for_update=True
        )
        snapshot = ensure_found(
            snapshot, WorldSnapshot, f"{world_id}:{generator_version}", identifier_type="world/version"
        )
        if expected_checksum is not None and expected_checksum != snapshot.snapshot_checksum:
            raise ResourceConflictException("World changed since road generation was requested")
        if snapshot.roads is not None:
            roads = WorldRoadsRead.model_validate(snapshot.roads)
            if roads.base_checksum != snapshot.snapshot_checksum or roads.version > ROAD_VERSION:
                raise ResourceConflictException(
                    "Existing roads have a different base or recipe; explicit migration required"
                )
            if roads.version == ROAD_VERSION:
                return snapshot
            if not upgrade:
                raise ResourceConflictException("An older road recipe exists; rerun with --upgrade")
        snapshot.roads = self._roads(snapshot)
        db_session.add(snapshot)
        await db_session.commit()
        return snapshot

    async def get_or_generate(self, db_session: AsyncSession, recipe: WorldRecipe | None = None) -> WorldSnapshot:
        """Return the persisted snapshot, generating and persisting it once if absent.

        Idempotent on (world_id, generator_version): an existing row is returned
        unchanged, so terrain and slots never drift between reads.
        """
        if recipe is None:
            if (version := active_version()) >= 2:
                built = await snapshot_crud.get_version(db_session, world_id=WORLD_ID, generator_version=version)
                if built is None:
                    raise ResourceConflictException(
                        f"World v{version} is not built; run `fo-cli backfill build-world` before switching to it"
                    )
                return built
            recipe = WorldRecipe(seed=LIVE_SEED, config=WorldConfig())
        existing = await snapshot_crud.get_version(
            db_session, world_id=recipe.world_id, generator_version=recipe.generator_version
        )
        if existing is not None:
            return existing

        # Terrain generation and road routing are seconds of pure CPU; running
        # them inline would stall every other request on this worker.
        world = await asyncio.to_thread(generate_world, recipe)
        snapshot = await asyncio.to_thread(self._to_model, recipe, world)
        try:
            await snapshot_crud.create(db_session, snapshot=snapshot)
            await db_session.commit()
        except IntegrityError:
            # Lost a creation race: another writer persisted this version first.
            # The unique constraint kept it to one row; return the winner.
            await db_session.rollback()
            winner = await snapshot_crud.get_version(
                db_session, world_id=recipe.world_id, generator_version=recipe.generator_version
            )
            if winner is None:
                raise
            return winner
        logger.info(
            "Generated world snapshot %s v%s (fingerprint=%s)",
            recipe.world_id,
            recipe.generator_version,
            world.recipe_fingerprint,
        )
        return snapshot

    @staticmethod
    def _roads(snapshot: WorldSnapshot) -> dict:
        return generate_roads(
            terrain=snapshot.terrain,
            width=snapshot.config["width"],
            height=snapshot.config["height"],
            seed=snapshot.seed,
            base_checksum=snapshot.snapshot_checksum,
            plan=road_plan(snapshot),
        ).model_dump(mode="json")

    @classmethod
    def _to_model(cls, recipe: WorldRecipe, world: GeneratedWorld) -> WorldSnapshot:
        snapshot = WorldSnapshot(
            world_id=recipe.world_id,
            generator_version=recipe.generator_version,
            seed=recipe.seed,
            # The whole config, derived programmatically so new fields cannot
            # silently diverge from the fingerprint input.
            config=asdict(recipe.config),
            recipe_fingerprint=world.recipe_fingerprint,
            snapshot_checksum=snapshot_checksum(world),
            terrain=list(world.terrain),
            slots=[asdict(slot) for slot in world.slots],
            anchors=[{"id": a.id, "coord_x": a.coord_x, "coord_y": a.coord_y} for a in recipe.anchors],
            elevation=world.elevation or None,
            rivers=[[list(point) for point in line] for line in world.rivers] or None,
        )
        snapshot.roads = cls._roads(snapshot)
        return snapshot


world_snapshot_service = WorldSnapshotService()
