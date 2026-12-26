"""Eligibility rules shared by manual and automatic room assignment."""

# TODO: relocate this room-assignment kernel outside services so CRUD can share it
# (dweller availability now lives in app/utils/dweller_availability.py).

import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from uuid import UUID

from sqlmodel import col
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core import db_locks
from app.core.enums import ADULT_AGE_GROUPS, STAT_BY_SPECIAL, DwellerStatusEnum, RoomTypeEnum, SPECIALEnum
from app.models.dweller import Dweller
from app.models.room import Room
from app.schemas.dweller import DwellerReadFull
from app.utils.dweller_availability import DwellerAction, purposeful_action_error
from app.utils.exceptions import ResourceConflictException, ValidationException

logger = logging.getLogger(__name__)

ABILITY_TO_STAT_MAP = STAT_BY_SPECIAL


def room_occupancy_lock_key(room_id: UUID) -> str:
    """Advisory-lock key guarding one room's occupant count.

    Assignment mutates the room's occupant count, so every manual and automatic
    move into the same room takes this key first: concurrent moves serialize
    instead of both reading the last free slot. Footprint changes (build,
    upgrade merge, backfill) serialize separately on the vault placement lock.
    """
    return f"room-occupancy:{room_id}"


def vault_placement_lock_key(vault_id: UUID) -> str:
    """Advisory-lock key guarding every placement change in one vault's grid.

    Construction, demolition, upgrade merging and the vault-wide merge backfill rewrite
    room footprints against the same grid, so they share a vault-scoped key: two
    placement changes cannot land on the same cells.
    """
    return f"vault-placement:{vault_id}"


@asynccontextmanager
async def vault_placement_guard(
    db_session: AsyncSession, vault_id: UUID, *, conflict_detail: str
) -> AsyncGenerator[None]:
    """Hold the vault's placement lock, raising ``conflict_detail`` when busy.

    The guard never commits or refreshes on the caller's behalf: the wrapped
    block owns its transaction and any state reload it needs after acquiring.
    """
    async with db_locks.hold_advisory_lock(db_session, vault_placement_lock_key(vault_id)) as acquired:
        if not acquired:
            raise ResourceConflictException(detail=conflict_detail)
        yield


def get_highest_special(dweller: Dweller | DwellerReadFull) -> SPECIALEnum:
    """Return the dweller's highest SPECIAL stat (ties resolve to the first listed stat)."""
    return max(ABILITY_TO_STAT_MAP, key=lambda stat: getattr(dweller, ABILITY_TO_STAT_MAP[stat]))


def calculate_room_capacity(room_size: int | None) -> int:
    """Return dweller slots from room size (2 dwellers per 3 size units, 0 when size is unknown)."""
    return (room_size // 3) * 2 if room_size else 0


#: The action a room asks of the dweller posted there. Unlisted categories ask for WORK: the
#: production-side rooms (production, crafting, training, theme, quest, response) all model the
#: day's posting. The exceptions are the two roles the rules already grant a non-reasoning body —
#: a fight in the Arena and a bed in the Living Quarters (CAPACITY) — which is why they must not
#: go through the WORK gate that closes both for feral ghouls and behemoths.
ROOM_ASSIGNMENT_ACTIONS: dict[RoomTypeEnum, DwellerAction] = {
    RoomTypeEnum.ARENA: DwellerAction.FIGHT,
    RoomTypeEnum.CAPACITY: DwellerAction.RESIDE,
}


def room_assignment_action(room: Room) -> DwellerAction:
    """The action a room requires of an occupant; every unlisted category requires WORK."""
    return ROOM_ASSIGNMENT_ACTIONS.get(room.category, DwellerAction.WORK)


def adult_assignment_conditions() -> tuple:
    """Return database conditions that select mature dwellers for automatic work assignment."""
    return (col(Dweller.age_group).in_(ADULT_AGE_GROUPS),)


async def validate_room_worker_capacity(db_session: AsyncSession, room: Room) -> None:
    """Refuse to overfill a room's worker slots, whose count must follow its footprint.

    2 workers per 3 size units (calculate_room_capacity); manual moves enforce the same count. Apprentices sit
    outside worker capacity; every other room counts all occupants.
    """
    # Count-then-move is a TOCTOU race: two assignments can both read the last free slot. A transaction-scoped lock
    # taken before the count is held until move_to_room commits, making check and move one critical section (a no-op
    # True outside PostgreSQL).
    if not await db_locks.try_advisory_xact_lock(db_session, room_occupancy_lock_key(room.id)):
        raise ResourceConflictException(detail=f"{room.name} is busy — try again")

    room_size = room.size if room.size is not None else room.size_min
    capacity = calculate_room_capacity(room_size)
    if capacity <= 0:
        # No footprint-based slots (unsized rooms, sub-3 fixtures): the formula does not speak for these rooms, so
        # manual assignment keeps its existing behaviour there.
        return

    from app.crud.dweller import dweller as dweller_crud

    occupants = await dweller_crud.count_in_room(
        db_session, room.id, include_apprentices=room.category != RoomTypeEnum.PRODUCTION
    )
    if occupants >= capacity:
        raise ResourceConflictException(detail=f"{room.name} is at full capacity ({capacity})")


async def validate_room_assignment(db_session: AsyncSession, dweller: Dweller, room: Room) -> None:
    """Gate a manual move on the room's own action, then on its worker slots.

    Most rooms model the day's posting and ask for WORK, but the Arena resolves combat and the
    Living Quarters houses a dweller: asking for FIGHT and RESIDE instead lets a feral ghoul or a
    behemoth reach the two things the state rules do grant them, without reopening work, training,
    exploration or socialising.

    A youth is handled separately: one junior worker per production room both assists production
    (at the reduced junior rate in the resource manager) and advances the room's SPECIAL while
    they are posted there.
    """
    from app.utils.room_rules import is_barbershop, is_corridor

    if is_corridor(room.name):
        raise ValidationException(detail="A corridor cannot house dwellers")
    if is_barbershop(room.name):
        raise ValidationException(detail="Nobody works in the Barbershop. Open it and choose a client instead.")
    if dweller.is_mature:
        if error := purposeful_action_error(dweller, room_assignment_action(room)):
            raise ValidationException(detail=error)
        await validate_room_worker_capacity(db_session, room)
        return
    if room.category == RoomTypeEnum.ARENA:
        raise ValidationException(detail="Only adult dwellers can fight in the Arena")
    if room.category != RoomTypeEnum.PRODUCTION:
        raise ValidationException(
            detail="Child and teen dwellers can only be assigned to production rooms as apprentices"
        )
    if room.ability is None:
        raise ValidationException(detail="Production room must have a SPECIAL ability for an apprentice")

    from app.crud.dweller import dweller as dweller_crud

    existing_apprentice = await dweller_crud.has_other_apprentice(
        db_session, room_id=room.id, exclude_dweller_id=dweller.id
    )
    if existing_apprentice:
        raise ValidationException(detail="This production room already has an apprentice")


def validate_automatic_assignment(dweller: Dweller) -> None:
    """Keep single-dweller auto-assign adult-only; youth are placed by the apprentice pass in room auto-assign flows.

    Auto-assign only ever targets production rooms, so the WORK gate is the right one here; the
    per-room action in :func:`room_assignment_action` belongs to the manual move path.
    """
    if not dweller.is_mature:
        raise ValidationException(detail="Child and teen dwellers must be assigned manually as apprentices")
    if error := purposeful_action_error(dweller, DwellerAction.WORK):
        raise ValidationException(detail=error)


async def release_graduated_apprentice(db_session: AsyncSession, dweller: Dweller) -> bool:
    """Unassign a grown apprentice whose room has no worker slot left; True when they were released.

    An apprentice sits outside a production room's worker cap, so the moment they become an adult
    they start counting against it. In a room already at capacity that would leave an overfilled
    room no move path can repair — every move refuses to overfill — so the new adult waits
    unassigned instead and the assignment pass posts them when a slot opens.

    Only production rooms have this shape; apprentices elsewhere are counted while they are young,
    so maturing changes nothing. The caller owns the transaction and must have already cleared
    ``apprentice_stat`` on the row.
    """
    if dweller.room_id is None:
        return False

    from app.crud.dweller import dweller as dweller_crud
    from app.crud.room import room as room_crud

    room = await room_crud.get_or_none(db_session, dweller.room_id)
    if room is None or room.category != RoomTypeEnum.PRODUCTION:
        return False
    room_size = room.size if room.size is not None else room.size_min
    capacity = calculate_room_capacity(room_size)
    if capacity <= 0:
        return False

    # The session flushes the cleared apprentice fields before this query, so the row would count
    # itself as a worker; ask the question without them.
    other_workers = await dweller_crud.count_in_room(
        db_session, room.id, include_apprentices=False, exclude_dweller_id=dweller.id
    )
    if other_workers + 1 <= capacity:
        return False

    dweller.room_id = None
    dweller.status = DwellerStatusEnum.IDLE
    db_session.add(dweller)
    logger.info("Graduated apprentice %s fits no worker slot in %s; left unassigned", dweller.id, room.name)
    return True
