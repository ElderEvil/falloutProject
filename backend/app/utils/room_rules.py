"""Room placement rules — elevator stacking and level-access gating.

R1: elevators only directly under another elevator. R2: non-elevator rooms above row 0
need an elevator on their level. D0: only outermost non-elevator rooms on a level may be
destroyed. D1: an elevator that is the only access to its level cannot be destroyed.
D2: an elevator with another directly below cannot be destroyed.

A corridor holds a whole 3-unit build slot. Rows written before it was stored that wide still
have a 1-unit footprint, so collision and adjacency always count the full slot.

Build violations raise VaultOperationException (API → 400); destroy violations raise
ValueError (room_service.destroy_room → 400).
"""

from uuid import UUID

from sqlalchemy import and_
from sqlmodel import col, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.game_config import game_config
from app.core.grid_config import UNITS_PER_ROOM
from app.models.room import Room, RoomBase
from app.utils.exceptions import VaultOperationException

ELEVATOR = "elevator"
CORRIDOR = "corridor"
BARBERSHOP = "barbershop"
RADIO_STUDIO = "Radio studio"


def is_elevator(room_name: str | None) -> bool:
    """Case-insensitive elevator name check."""
    return room_name is not None and room_name.strip().lower() == ELEVATOR


def is_corridor(room_name: str | None) -> bool:
    """Case-insensitive corridor name check."""
    return room_name is not None and room_name.strip().lower() == CORRIDOR


def is_barbershop(room_name: str | None) -> bool:
    """Case-insensitive Barbershop name check. Clients visit it; nobody is posted there."""
    return room_name is not None and room_name.strip().lower() == BARBERSHOP


async def validate_build_placement(
    db_session: AsyncSession,
    vault_id: UUID,
    room_name: str,
    coordinate_x: int,
    coordinate_y: int,
    size: int,
    tier: int | None = None,
    *,
    exclude_room_id: UUID | None = None,
    require_adjacency: bool = True,
) -> None:
    """Enforce R1 (elevator stacking), R2 (level access), and footprint rules."""
    if is_elevator(room_name):
        elevator_above = await db_session.exec(
            select(Room).where(
                and_(
                    col(Room.vault_id) == vault_id,
                    col(Room.name) == "Elevator",
                    col(Room.coordinate_x) == coordinate_x,
                    col(Room.coordinate_y) == coordinate_y - 1,
                )
            )
        )
        if elevator_above.first() is None:
            raise VaultOperationException(
                detail=(
                    f"Cannot build elevator at ({coordinate_x}, {coordinate_y}): "
                    "elevators must be built directly under another elevator."
                )
            )
        await _validate_footprint(
            db_session,
            vault_id,
            room_name,
            coordinate_x,
            coordinate_y,
            size,
            tier=tier,
            require_adjacency=False,
            exclude_room_id=exclude_room_id,
        )
        return

    if coordinate_y > 0:
        elevator_on_level = await db_session.exec(
            select(Room).where(
                and_(
                    col(Room.vault_id) == vault_id,
                    col(Room.name) == "Elevator",
                    col(Room.coordinate_y) == coordinate_y,
                )
            )
        )
        if elevator_on_level.first() is None:
            raise VaultOperationException(
                detail=(
                    f"Cannot build {room_name} at ({coordinate_x}, {coordinate_y}): "
                    f"level {coordinate_y} has no elevator. Build an elevator first."
                )
            )

    await _validate_footprint(
        db_session,
        vault_id,
        room_name,
        coordinate_x,
        coordinate_y,
        size,
        tier=tier,
        require_adjacency=require_adjacency,
        exclude_room_id=exclude_room_id,
    )


def _room_span(room: Room) -> tuple[int, int]:
    start = room.coordinate_x
    if start is None:
        raise VaultOperationException(detail=f"Room {room.name} has no grid position.")
    size = room.size if room.size is not None else room.size_min
    return start, start + size - 1


def _occupancy_span(room: Room) -> tuple[int, int]:
    """Span the room reserves on its row: a 1-unit legacy corridor still holds its whole build slot."""
    start, end = _room_span(room)
    if is_corridor(room.name):
        return start, start + UNITS_PER_ROOM - 1
    return start, end


async def _validate_footprint(
    db_session: AsyncSession,
    vault_id: UUID,
    room_name: str,
    coordinate_x: int,
    coordinate_y: int,
    size: int,
    tier: int | None = None,
    require_adjacency: bool = True,
    exclude_room_id: UUID | None = None,
) -> None:
    """Reject overlapping footprints and rooms that touch nothing on their level."""
    rooms_on_level = [
        room
        for room in (
            (
                await db_session.exec(
                    select(Room).where(
                        and_(
                            col(Room.vault_id) == vault_id,
                            col(Room.coordinate_y) == coordinate_y,
                            col(Room.coordinate_x).is_not(None),
                        )
                    )
                )
            ).all()
            or []
        )
        if room.id != exclude_room_id
    ]

    expansion = next(
        (
            room
            for room in rooms_on_level
            if room.coordinate_x == coordinate_x and room.name == room_name and (tier is None or room.tier == tier)
        ),
        None,
    )
    start = coordinate_x
    end = coordinate_x + (UNITS_PER_ROOM if is_corridor(room_name) else size) - 1
    if expansion is not None:
        end = _room_span(expansion)[1] + size

    for room in rooms_on_level:
        if room is expansion:
            continue
        room_start, room_end = _occupancy_span(room)
        if start <= room_end and room_start <= end:
            raise VaultOperationException(
                detail=(f"Cannot build {room_name} at ({coordinate_x}, {coordinate_y}): overlaps {room.name}.")
            )

    if expansion is not None or not require_adjacency:
        return

    touches_existing = any(
        _occupancy_span(room)[1] + 1 == start or end + 1 == _occupancy_span(room)[0] for room in rooms_on_level
    )
    if not touches_existing:
        raise VaultOperationException(
            detail=(
                f"Cannot build {room_name} at ({coordinate_x}, {coordinate_y}): "
                "rooms must be built next to another room or an elevator."
            )
        )


def validate_row_end_destroy(room: Room, rooms: list[Room]) -> None:
    """Only the outermost room on either side of a floor may be demolished."""
    if is_elevator(room.name) or is_corridor(room.name) or room.coordinate_x is None:
        return
    start, end = _room_span(room)
    spans = [
        _room_span(other)
        for other in rooms
        if other.coordinate_y == room.coordinate_y and other.id != room.id and other.coordinate_x is not None
    ]
    if any(right < start for _, right in spans) and any(left > end for left, _ in spans):
        raise ValueError("Only rooms at the end of a row can be destroyed. Remove the outer rooms first.")


async def validate_elevator_destroy(db_session: AsyncSession, elevator_room: Room) -> None:
    """Enforce D2 (nothing stacked below) and D1 (no stranded rooms) before a destroy."""
    if not is_elevator(elevator_room.name):
        return
    if elevator_room.coordinate_x is None or elevator_room.coordinate_y is None:
        return

    # D2: an elevator directly below depends on this one — removing it breaks the stack.
    elevator_below = await db_session.exec(
        select(Room).where(
            and_(
                col(Room.vault_id) == elevator_room.vault_id,
                col(Room.name) == "Elevator",
                col(Room.coordinate_x) == elevator_room.coordinate_x,
                col(Room.coordinate_y) == elevator_room.coordinate_y + 1,
            )
        )
    )
    if elevator_below.first() is not None:
        raise ValueError("Cannot destroy this elevator: another elevator is stacked directly below it.")

    # D1: if this is the only elevator on its level, rooms there would be stranded.
    elevators_result = await db_session.exec(
        select(Room).where(and_(col(Room.vault_id) == elevator_room.vault_id, col(Room.name) == "Elevator"))
    )
    all_elevators = elevators_result.all()
    elevator_level = elevator_room.coordinate_y
    elevators_on_level = [
        elevator
        for elevator in all_elevators
        if elevator.coordinate_y == elevator_level and elevator.id != elevator_room.id
    ]
    if elevators_on_level:
        return

    rooms_on_level_result = await db_session.exec(
        select(Room).where(
            and_(
                col(Room.vault_id) == elevator_room.vault_id,
                col(Room.coordinate_y) == elevator_level,
                col(Room.name) != "Elevator",
                col(Room.id) != elevator_room.id,
            )
        )
    )
    other_rooms_on_level = list(rooms_on_level_result.all())
    if other_rooms_on_level:
        raise ValueError(
            f"Cannot destroy this elevator. It provides the only access to level {elevator_level} "
            f"which contains {len(other_rooms_on_level)} other room(s)."
        )


def room_refund(room: RoomBase) -> int:
    """Exact allocated refund, or the historical formula for untouched rooms."""
    allocated = getattr(room, "refund_caps", None)
    if allocated is not None:
        return int(allocated)
    total = room.base_cost + (room.incremental_cost or 0)
    if room.tier >= 2:
        total += room.t2_upgrade_cost or 0
    if room.tier >= 3:
        total += room.t3_upgrade_cost or 0
    return int(total * room.segment_count * game_config.resource.destroy_room_refund_rate)
