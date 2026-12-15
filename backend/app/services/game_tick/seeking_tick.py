"""Room-seeking tick phase: unhappy idle/resting dwellers drift toward company (dark-shipped flag).

The phase adds no movement semantics of its own — every move goes through
``DwellerService.move_to_room``'s validated path, so a seeking move can never overfill a room.
Moves are committed by :func:`finish_seeking` right after the phase, so a later recoverable phase
(which rolls the shared tick transaction back) cannot undo them; cooldowns are only applied once
that commit succeeds, so they always track a move that actually persisted.
"""

import logging
from typing import TYPE_CHECKING
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import DwellerStatusEnum, RoomTypeEnum
from app.core.game_config import game_config
from app.crud import dweller as crud_dweller
from app.crud import room as crud_room
from app.crud.relationship import relationship_crud
from app.services.game_tick.tick_results import SeekingStats
from app.services.room_assignment_policy import calculate_room_capacity, room_assignment_action
from app.utils.dweller_availability import purposeful_action_error
from app.utils.exceptions import ResourceConflictException, ValidationException

if TYPE_CHECKING:
    from app.models.dweller import Dweller
    from app.models.room import Room

logger = logging.getLogger(__name__)

# Per-vault, per-dweller cooldown remaining, in vault ticks. Keyed by vault_id because one
# process_game_tick runs many vaults on one loop and aging must never let vault B's tick clear
# vault A's cooldown. In-memory like _social_sweep_state: a restart resets it and a missed cycle
# only delays a move.
_cooldowns: dict[UUID, dict[UUID, int]] = {}

# db_session.info key parking moved dweller ids until finish_seeking commits the phase.
_MOVED_IDS_KEY = "seeking_moved_ids"


def reset_cooldowns() -> None:
    """Test hook: clear the in-memory cooldown table."""
    _cooldowns.clear()


def cooldown_remaining(vault_id: UUID, dweller_id: UUID) -> int:
    return _cooldowns.get(vault_id, {}).get(dweller_id, 0)


async def finish_seeking(db_session: AsyncSession, vault_id: UUID) -> None:
    """Commit the seeking phase's moves, then apply cooldowns only if the commit succeeded.

    Seeking moves flush into the shared tick transaction; a later recoverable phase (storage,
    vitals, arena) rolls that transaction back, silently undoing the moves while the stats and the
    in-memory cooldown say otherwise. Committing here, right after the phase (the radio phase does
    the same), makes each move durable before anything can roll it back. Cooldowns are keyed to
    moved ids parked in ``db_session.info`` and are set only after commit returns, so a failed
    commit leaves no phantom cooldown and the parked ids are consumed either way (no leak).
    """
    moved = db_session.info.get(_MOVED_IDS_KEY, {}).pop(vault_id, [])
    await db_session.commit()
    for dweller_id in moved:
        _cooldowns.setdefault(vault_id, {})[dweller_id] = game_config.features.seeking_cooldown_ticks


def _park_moved(db_session: AsyncSession, vault_id: UUID, dweller_id: UUID) -> None:
    db_session.info.setdefault(_MOVED_IDS_KEY, {}).setdefault(vault_id, []).append(dweller_id)


async def process_seeking(db_session: AsyncSession, vault_id: UUID) -> SeekingStats:
    """Move below-threshold idlers toward the room with the most affinity pull, batch-bounded."""
    stats: SeekingStats = {"moved": 0, "skipped_no_capacity": 0, "skipped_cooldown": 0}
    if not game_config.features.dweller_room_seeking:
        return stats

    # Age only this vault's cooldown entries; another vault's tick must not clear ours.
    vault_cooldowns = _cooldowns.setdefault(vault_id, {})
    for dweller_id in list(vault_cooldowns):
        vault_cooldowns[dweller_id] -= 1
        if vault_cooldowns[dweller_id] <= 0:
            del vault_cooldowns[dweller_id]

    threshold = game_config.features.seeking_happiness_threshold
    seekers = list(
        await crud_dweller.get_seek_candidates(
            db_session,
            vault_id,
            statuses=(DwellerStatusEnum.IDLE, DwellerStatusEnum.RESTING),
            max_happiness=threshold,
        )
    )
    if not seekers:
        return stats

    occupancy_rows = await crud_dweller.get_room_occupancy(db_session, vault_id)
    occupants_by_room: dict[UUID, list[UUID]] = {}
    apprentices_by_room: dict[UUID, set[UUID]] = {}
    for room_id, dweller_id, is_apprentice in occupancy_rows:
        occupants_by_room.setdefault(room_id, []).append(dweller_id)
        if is_apprentice:
            apprentices_by_room.setdefault(room_id, set()).add(dweller_id)

    affinity_to: dict[UUID, dict[UUID, int]] = {}
    relationships = await relationship_crud.get_involving_any(db_session, {seeker.id for seeker in seekers})
    for relationship in relationships:
        side = affinity_to.setdefault(relationship.dweller_1_id, {})
        side[relationship.dweller_2_id] = relationship.affinity
        side = affinity_to.setdefault(relationship.dweller_2_id, {})
        side[relationship.dweller_1_id] = relationship.affinity

    rooms = {room.id: room for room in await crud_room.get_all_by_vault(db_session, vault_id)}

    max_moves = game_config.features.seeking_max_moves_per_tick
    for seeker in seekers:
        if stats["moved"] >= max_moves:
            break
        if seeker.id in vault_cooldowns:
            stats["skipped_cooldown"] += 1
            continue
        target = _best_room(seeker, affinity_to.get(seeker.id, {}), rooms, occupants_by_room, apprentices_by_room)
        if target is None:
            stats["skipped_no_capacity"] += 1
            continue
        captured_room_id = seeker.room_id
        if target == captured_room_id:
            # Already in the best room — moving would change nothing.
            continue
        # Recheck eligibility under the row lock: a player assignment between the candidate scan
        # and the move can flip an IDLE dweller to WORKING, and move_to_room only rejects
        # EXPLORING/RAIDING. Locking the row and probing status/happiness/room here makes sure a
        # seeking move never silently undoes the player's assignment.
        locked = await crud_dweller.get_for_update(db_session, seeker.id)
        if (
            locked is None
            or locked.status not in (DwellerStatusEnum.IDLE, DwellerStatusEnum.RESTING)
            or locked.happiness > threshold
            or locked.room_id != captured_room_id
        ):
            continue
        try:
            from app.services.dweller_service import dweller_service

            await dweller_service.move_to_room(db_session, seeker.id, target, commit=False)
        except (ResourceConflictException, ValidationException) as exc:
            # Another writer took the slot between scan and move, or validation refused the
            # room for this dweller (e.g. a non-reasoning adult toward a WORK room); the room's
            # own lock decided, so the capacity contract still holds.
            logger.debug("Seeking move refused for dweller %s: %s", seeker.id, exc.detail)
            stats["skipped_no_capacity"] += 1
            continue
        stats["moved"] += 1
        _park_moved(db_session, vault_id, seeker.id)
        # Keep the in-memory occupancy honest so later seekers in this batch see both the taken
        # slot and the one this move freed in its previous room.
        if captured_room_id is not None:
            occupants = occupants_by_room.get(captured_room_id)
            if occupants is not None and seeker.id in occupants:
                occupants.remove(seeker.id)
            apprentices_by_room.get(captured_room_id, set()).discard(seeker.id)
        occupants_by_room.setdefault(target, []).append(seeker.id)
        if seeker.apprentice_started_at is not None:
            apprentices_by_room.setdefault(target, set()).add(seeker.id)
    return stats


def _best_room(
    seeker: "Dweller",
    affinity: dict[UUID, int],
    rooms: dict[UUID, "Room"],
    occupants_by_room: dict[UUID, list[UUID]],
    apprentices_by_room: dict[UUID, set[UUID]],
) -> UUID | None:
    """Pick the room with the most affinity pull, then the most company, then free capacity; None when full.

    Company (occupants other than the seeker) outranks free space so a seeker with no ties drifts
    toward people instead of into the emptiest room. An adult is only ranked into rooms whose action
    it may take (``validate_room_assignment``'s adult gate), so a feral ghoul is never sent to a
    WORK room it would be refused. Capacity mirrors ``count_in_room``'s
    worker-slot rule: apprentices sit outside a production room's worker capacity but every other
    room counts all occupants. Affinity scoring still weighs every occupant.
    """
    best: tuple[tuple[int, int, int], UUID] | None = None
    for room_id, room in rooms.items():
        if seeker.is_mature and purposeful_action_error(seeker, room_assignment_action(room)) is not None:
            continue
        capacity = calculate_room_capacity(room.size if room.size is not None else room.size_min)
        if capacity <= 0:
            continue
        occupants = occupants_by_room.get(room_id, [])
        apprentices = apprentices_by_room.get(room_id, set())
        worker_count = len(occupants) - len(apprentices) if room.category == RoomTypeEnum.PRODUCTION else len(occupants)
        if worker_count >= capacity:
            continue
        pull = sum(affinity.get(occupant, 0) for occupant in occupants)
        company = sum(1 for occupant in occupants if occupant != seeker.id)
        score = (pull, company, capacity - worker_count)
        if best is None or score > best[0]:
            best = (score, room_id)
    if best is None:
        return None
    return best[1]
