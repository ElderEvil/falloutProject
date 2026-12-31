"""Map discovery: journey places, spatial discovery, routes, and the reclear sweep.

The discovery registrations are best-effort: a failed flush rolls back and is
logged rather than raised, so the surrounding exploration event can continue
without a map link.
"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING
from uuid import UUID

from app.core.enums import DwellerLocationRelationEnum, LocationTypeEnum, NotificationPriority, NotificationType
from app.core.game_config import game_config
from app.crud.exploration import exploration as exploration_crud
from app.crud.vault import vault as vault_crud
from app.crud.vault_slot import vault_slot as vault_slot_crud
from app.crud.world_location import world_location as wl_crud
from app.models.exploration import IN_PROGRESS_STATUSES
from app.schemas.wasteland_location import DiscoveryRoutePoint, DiscoveryRouteRead
from app.services.map.world_generation import WorldConfig
from app.services.notification_service import notification_service
from app.services.world_snapshot_service import active_version, world_snapshot_service
from app.utils import road_routes, world_terrain
from app.utils.places import WORLD_SCALE
from app.utils.time import utcnow
from app.utils.vault_slots import all_slot_coords, slot_coords

if TYPE_CHECKING:
    from sqlmodel.ext.asyncio.session import AsyncSession

    from app.models.world_location import WorldLocation
    from app.utils.road_routes import Booth

logger = logging.getLogger(__name__)


async def _link_discovery(
    db_session: AsyncSession,
    vault_id: UUID,
    exploration_id: UUID,
    dweller_id: UUID,
    location: WorldLocation,
) -> None:
    """Create the vault state + dweller link for a resolved discovery place."""
    await wl_crud.get_or_create_state(
        db_session,
        vault_id,
        location.id,
        LocationTypeEnum.DISCOVERY,
        exploration_id=exploration_id,
        commit=False,
    )
    await wl_crud.link_dweller(
        db_session,
        dweller_id,
        location.id,
        DwellerLocationRelationEnum.VISITED,
        is_unlocked=True,
        commit=False,
    )


async def register_discovery(
    db_session: AsyncSession,
    vault_id: UUID,
    exploration_id: UUID,
    dweller_id: UUID,
    location_name: str,
) -> WorldLocation | None:
    """Upsert a DISCOVERY state and unlock the place for the exploring dweller (best-effort)."""
    try:
        location = await wl_crud.get_or_create_location(
            db_session,
            location_name[:64],
            commit=False,
        )
        await _link_discovery(db_session, vault_id, exploration_id, dweller_id, location)
    except Exception:
        # A failed flush leaves SQLAlchemy's transaction unusable. This registration is best-effort and runs before
        # the event mutation, so reset it and let the discovery event continue without a link.
        await db_session.rollback()
        logger.exception(
            "register_discovery failed: vault=%s exploration=%s name=%r",
            vault_id,
            exploration_id,
            location_name,
        )
        return None
    else:
        return location


async def _create_journey_place(
    db_session: AsyncSession,
    exploration_id: UUID,
    location_name: str,
    coord_x: float,
    coord_y: float,
) -> WorldLocation:
    """A new spatial row keyed to journey and position, not to the name.

    Identity is a pure function of the inputs, so concurrent discoveries
    cannot race on allocation: same position merges (one place), different
    positions never compete for one row.
    """
    key = f"{exploration_id}:{coord_x:.1f},{coord_y:.1f}"
    return await wl_crud.get_or_create_location(
        db_session,
        location_name[:64],
        coords=(coord_x, coord_y),
        normalized_name=key,
        commit=False,
    )


async def register_spatial_discovery(
    db_session: AsyncSession,
    vault_id: UUID,
    exploration_id: UUID,
    dweller_id: UUID,
    location_name: str,
    position: tuple[float, float],
    world_version: int | None,
) -> WorldLocation | None:
    """Register a discovery found while moving: nearby place, else journey-scoped.

    An existing PLACE within the fog's site radius is claimed where it stands (coordinates never move); else a
    new place snaps to the nearest land tile at the explorer's position, keyed to the journey so distant
    same-name rows cannot hijack it. Best-effort.
    """
    try:
        coord_x, coord_y = position
        snapshot = (
            await world_snapshot_service.geography(db_session, world_version) if world_version is not None else None
        )
        if snapshot is not None:
            radius = world_terrain.reveal_radius_registry(snapshot, world_terrain.SITE_REVEAL_TILES)
            nearby = await wl_crud.get_nearest_within(db_session, coord_x, coord_y, radius)
            if nearby is not None:
                location = nearby
            else:
                coord_x, coord_y = world_terrain.nearest_land(snapshot, coord_x, coord_y)
                location = await _create_journey_place(db_session, exploration_id, location_name, coord_x, coord_y)
        else:
            location = await _create_journey_place(db_session, exploration_id, location_name, coord_x, coord_y)
        await _link_discovery(db_session, vault_id, exploration_id, dweller_id, location)
    except Exception:
        await db_session.rollback()
        logger.exception(
            "register_spatial_discovery failed: vault=%s exploration=%s name=%r",
            vault_id,
            exploration_id,
            location_name,
        )
        return None
    else:
        return location


async def get_discovery_routes(db_session: AsyncSession, vault_id: UUID) -> list[DiscoveryRouteRead]:
    """Project a journey into ordered map coordinates.

    Spatial runs use the persisted movement trail; legacy runs use discovery events (WastelandLocation dedupes
    by name and cannot represent repeated visits). Older events without coordinates are omitted.
    """
    explorations = await exploration_crud.list_trails(db_session, vault_id=vault_id)
    routes: list[DiscoveryRouteRead] = []
    for exploration in explorations:
        points = (
            _movement_route_points(exploration)
            if exploration.heading_degrees is not None
            else _discovery_route_points(exploration)
        )
        if len(points) >= 2:
            points.sort(key=lambda point: point.timestamp)
            routes.append(
                DiscoveryRouteRead(
                    exploration_id=exploration.id,
                    points=points,
                    is_active=exploration.status in IN_PROGRESS_STATUSES,
                )
            )
    return routes


def _movement_route_points(exploration) -> list[DiscoveryRoutePoint]:
    """A spatial run's traveled path, scaled into wire coordinates."""
    points: list[DiscoveryRoutePoint] = []
    for step in exploration.trail or []:
        coord_x = step.get("x")
        coord_y = step.get("y")
        timestamp = step.get("t")
        if coord_x is None or coord_y is None or not isinstance(timestamp, str):
            continue
        points.append(
            DiscoveryRoutePoint(
                coord_x=round(float(coord_x) * WORLD_SCALE, 1),
                coord_y=round(float(coord_y) * WORLD_SCALE, 1),
                timestamp=timestamp,
            )
        )
    return points


def _discovery_route_points(exploration) -> list[DiscoveryRoutePoint]:
    """A legacy run's discovery events, scaled into wire coordinates."""
    points: list[DiscoveryRoutePoint] = []
    for event in exploration.events or []:
        if event.get("type") != "discovery":
            continue
        location_id = event.get("location_id")
        coord_x = event.get("coord_x")
        coord_y = event.get("coord_y")
        timestamp = event.get("timestamp")
        if location_id is None or coord_x is None or coord_y is None or not isinstance(timestamp, str):
            continue
        points.append(
            DiscoveryRoutePoint(
                location_id=location_id,
                coord_x=round(float(coord_x) * WORLD_SCALE, 1),
                coord_y=round(float(coord_y) * WORLD_SCALE, 1),
                timestamp=timestamp,
            )
        )
    return points


async def sweep_reclears(db_session: AsyncSession) -> int:
    """Null elapsed reclear windows and notify owners the point is ready again.

    The null is the idempotency guard: a second sweep finds nothing. A vault
    whose owner row is missing is skipped without aborting the sweep.
    """
    pairs = await wl_crud.get_elapsed_reclears(db_session, utcnow())
    for location, state in pairs:
        state.reclear_available_at = None
        db_session.add(state)
        vault = await vault_crud.get_or_none(db_session, state.vault_id)
        if vault is None:
            logger.error("Cannot notify reclear ready: vault=%s not found", state.vault_id)
            continue
        await notification_service.create_and_send(
            db_session,
            user_id=vault.user_id,
            vault_id=vault.id,
            notification_type=NotificationType.LOCATION_READY,
            priority=NotificationPriority.NORMAL,
            title=f"{location.name} ready",
            message=f"{location.name} is ready to be cleared again.",
            meta_data={
                "location_id": str(state.location_id),
                "location_name": location.name,
            },
            commit=False,
        )
    await db_session.commit()
    await notification_service.deliver_deferred_notifications(db_session)
    return len(pairs)


async def visible_tollbooths(db_session: AsyncSession, explored: bytes | bytearray, tiles: int) -> list[Booth]:
    """The current world's tollbooths this fog mask has uncovered; none while the feature is dark."""
    if not game_config.features.road_tollbooths:
        return []
    snapshot = await world_snapshot_service.get_or_generate(db_session)
    return road_routes.visible(road_routes.booths(snapshot.roads, list(all_slot_coords())), explored, tiles)


async def grid_tiles(db_session: AsyncSession) -> int:
    """Tiles per side of the current world grid (the fog mask's resolution)."""
    snapshot = await world_snapshot_service.geography(db_session, active_version())
    return snapshot.config["width"] if snapshot is not None else WorldConfig().width


def explored_from(
    tiles: int,
    *,
    home: tuple[float, float] | None,
    known: list[tuple[float, float]],
    routes: list[DiscoveryRouteRead],
) -> bytearray:
    """The fog mask from wire-space known places and discovery routes: the one rule for map and routing."""
    return world_terrain.explored_mask(
        tiles=tiles,
        home=home,
        known=known,
        trail_points=[(p.coord_x, p.coord_y) for route in routes for p in route.points],
        # Movement trails (every point location-free) reveal their segments; legacy hops do not.
        travel_routes=[
            [(p.coord_x, p.coord_y) for p in route.points]
            for route in routes
            if route.points and all(p.location_id is None for p in route.points)
        ],
    )


async def vault_explored(db_session: AsyncSession, vault_id: UUID) -> tuple[bytearray, int]:
    """The vault's fog mask and grid size, loaded the way the map read builds it (home or unlocked = known)."""
    pairs = await wl_crud.get_states_by_vault(db_session, vault_id)
    refs = await wl_crud.get_dweller_refs(db_session, vault_id, [state.location_id for _, state in pairs])
    home: tuple[float, float] | None = None
    known: list[tuple[float, float]] = []
    for location, state in pairs:
        wire = (round(location.coord_x * WORLD_SCALE, 1), round(location.coord_y * WORLD_SCALE, 1))
        is_home = state.type == LocationTypeEnum.HOME_VAULT
        if is_home and home is None:
            home = wire
        if is_home or any(ref.get("is_unlocked") for ref in refs.get(state.location_id, [])):
            known.append(wire)
    if home is None and (slot := await vault_slot_crud.get_by_vault(db_session, vault_id)) is not None:
        # Before the map first creates the home marker, the vault's own placement is still home ground.
        slot_x, slot_y = slot_coords(slot.slot_index)
        home = (round(slot_x * WORLD_SCALE, 1), round(slot_y * WORLD_SCALE, 1))
        known.append(home)
    tiles = await grid_tiles(db_session)
    routes = await get_discovery_routes(db_session, vault_id)
    return explored_from(tiles, home=home, known=known, routes=routes), tiles
