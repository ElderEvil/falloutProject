"""Room-seeking tick phase: unhappy idle/resting dwellers drift toward company (dark-shipped flag).

The phase adds no movement semantics of its own — every move goes through
``DwellerService.move_to_room``'s validated path, so a seeking move can never overfill a room.
"""

import logging
from typing import TYPE_CHECKING
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import DwellerStatusEnum
from app.core.game_config import game_config
from app.crud import dweller as crud_dweller
from app.crud import room as crud_room
from app.crud.relationship import relationship_crud
from app.services.game_tick.tick_results import SeekingStats
from app.services.room_assignment_policy import calculate_room_capacity
from app.utils.exceptions import ResourceConflictException, ValidationException

if TYPE_CHECKING:
    from app.models.room import Room

logger = logging.getLogger(__name__)

# Per-dweller cooldown remaining, in vault ticks. In-memory like _social_sweep_state: a restart
# resets it and a missed cycle only delays a move.
_cooldowns: dict[UUID, int] = {}


def reset_cooldowns() -> None:
    """Test hook: clear the in-memory cooldown table."""
    _cooldowns.clear()


def cooldown_remaining(dweller_id: UUID) -> int:
    return _cooldowns.get(dweller_id, 0)


async def process_seeking(db_session: AsyncSession, vault_id: UUID) -> SeekingStats:
    """Move below-threshold idlers toward the room with the most affinity pull, batch-bounded."""
    stats: SeekingStats = {"moved": 0, "skipped_no_capacity": 0, "skipped_cooldown": 0}
    if not game_config.features.dweller_room_seeking:
        return stats

    for dweller_id in list(_cooldowns):
        _cooldowns[dweller_id] -= 1
        if _cooldowns[dweller_id] <= 0:
            del _cooldowns[dweller_id]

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
    for room_id, dweller_id in occupancy_rows:
        occupants_by_room.setdefault(room_id, []).append(dweller_id)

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
        if seeker.id in _cooldowns:
            stats["skipped_cooldown"] += 1
            continue
        target = _best_room(affinity_to.get(seeker.id, {}), rooms, occupants_by_room)
        if target is None:
            stats["skipped_no_capacity"] += 1
            continue
        if target == seeker.room_id:
            # Already in the best room — moving would change nothing.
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
        _cooldowns[seeker.id] = game_config.features.seeking_cooldown_ticks
        # Keep the in-memory occupancy honest so later seekers in this batch see the taken slot.
        occupants_by_room.setdefault(target, []).append(seeker.id)
    return stats


def _best_room(
    affinity: dict[UUID, int],
    rooms: dict[UUID, "Room"],
    occupants_by_room: dict[UUID, list[UUID]],
) -> UUID | None:
    """Pick the room with the most affinity pull, free capacity as the tie-break; None when full."""
    best: tuple[tuple[int, int], UUID] | None = None
    for room_id, room in rooms.items():
        capacity = calculate_room_capacity(room.size if room.size is not None else room.size_min)
        if capacity <= 0:
            continue
        occupants = occupants_by_room.get(room_id, [])
        if len(occupants) >= capacity:
            continue
        pull = sum(affinity.get(occupant, 0) for occupant in occupants)
        score = (pull, capacity - len(occupants))
        if best is None or score > best[0]:
            best = (score, room_id)
    if best is None:
        return None
    return best[1]
