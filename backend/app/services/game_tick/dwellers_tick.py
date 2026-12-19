"""Dweller-phase tick logic for the game loop; GameLoopService keeps same-named thin delegates."""

import logging
import math
import random
from functools import partial
from types import ModuleType
from uuid import UUID

from sqlalchemy.exc import SQLAlchemyError
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import NotificationType, RoomTypeEnum
from app.core.game_config import game_config
from app.crud import dweller as crud_dweller
from app.crud import expedition_run as crud_expedition_run
from app.crud import exploration as crud_exploration
from app.crud import room as crud_room
from app.crud.game_state import game_state_crud
from app.crud.vault import vault as vault_crud
from app.services.exploration.dispatch_resolution import resolve_dispatch_arrival
from app.services.exploration.expedition import expedition_service
from app.services.exploration.locking import lock_exploration_with_vault_claim
from app.services.exploration.tollbooths import tollbooth_service
from app.services.exploration_service import exploration_service
from app.services.game_tick import progression_tick
from app.services.game_tick.deprivation import DeprivationResult, apply_deprivation
from app.services.game_tick.guard import guard_phase, recover_session, refresh_after_recovery
from app.services.game_tick.tick_results import (
    ApprenticeStats,
    DwellersStats,
    ExplorationStats,
    TrainingStats,
    WorkXpStats,
)
from app.services.happiness_service import happiness_service
from app.services.notification_service import notification_service
from app.utils.exceptions import ResourceNotFoundException, VaultOperationException
from app.utils.time import utcnow

logger = logging.getLogger(__name__)


async def _announce_deprivation(db_session: AsyncSession, vault_id: UUID, result: DeprivationResult) -> None:
    """Warn once per transition; the rows are staged in the phase transaction and pushed after its commit."""

    async def send(user_id: UUID, *, notification_type: NotificationType, title: str, message: str) -> None:
        await notification_service.create_and_send(
            db_session, user_id, notification_type, title, message, vault_id=vault_id, commit=False
        )

    if result.entered_hunger or result.entered_thirst:
        missing = "food" if result.entered_hunger else "water"
        await notification_service.notify_owner(
            db_session,
            vault_id,
            sender=partial(
                send,
                notification_type=NotificationType.RESOURCE_LOW,
                title="Rations running out",
                message=f"The vault has no {missing}: crews are working at reduced output.",
            ),
            context="deprivation warning",
        )
    if result.became_critical:
        await notification_service.notify_owner(
            db_session,
            vault_id,
            sender=partial(
                send,
                notification_type=NotificationType.RESOURCE_CRITICAL,
                title="Deprivation is critical",
                message="Dwellers cannot recover further without supplies.",
            ),
            context="deprivation critical",
        )


async def process_explorations(db_session: AsyncSession, vault_id: UUID) -> ExplorationStats:
    """Process all in-progress explorations for a vault.

    Events fire when due; send the dweller home at duration end (loot/rewards wait for arrival), finalize once
    back.
    """
    stats: ExplorationStats = {
        "active_count": 0,
        "events_generated": 0,
        "returning": 0,
        "completed": 0,
    }

    try:
        # Get all active explorations for this vault
        active_explorations = await crud_exploration.get_by_vault(
            db_session,
            vault_id=vault_id,
            active_only=True,
        )

        stats["active_count"] = len(active_explorations)

        # Iterate the ids captured up front: recover_session expires the ORM instances, so a later iteration must not
        # read one to build its label.
        exploration_ids = [exploration.id for exploration in active_explorations]
        for index, exploration_id in enumerate(exploration_ids):
            error = await guard_phase(
                f"Error processing exploration {exploration_id}",
                partial(_process_single_exploration, db_session, stats, active_explorations[index]),
                catch=(SQLAlchemyError, ValueError, RuntimeError),
                db_session=db_session,
            )
            if error is not None:
                await refresh_after_recovery(db_session, active_explorations[index + 1 :])

    except (SQLAlchemyError, ResourceNotFoundException) as e:
        await recover_session(db_session)
        logger.error(f"Error loading explorations for vault {vault_id}: {e}", exc_info=True)
        stats["error"] = str(e)

    return stats


async def _process_single_exploration(db_session: AsyncSession, stats: ExplorationStats, exploration) -> None:
    # Re-read under the shared vault claim (claim -> exploration) so the site-run check below cannot race a concurrent
    # site entry; the bulk-loaded instance may be stale.
    locked = await lock_exploration_with_vault_claim(
        db_session, exploration.id, missing_ok=True, vault_id=exploration.vault_id
    )
    if locked is None:
        return
    exploration = locked

    # Spatial runs move through the world; advance() owns their movement clock, the forward->return transition, and
    # arrival detection. Events still fire during the forward phase (with name-derived registry placement suppressed).
    if exploration.heading_degrees is not None:
        was_active = exploration.is_active()
        exploration = await exploration_service.advance(db_session, exploration.id, exploration=exploration)
        if was_active and exploration.is_returning():
            stats["returning"] += 1
        if exploration.is_returning() and exploration.return_time_remaining_seconds() <= 0:
            # An open site encounter defers arrival: the dweller is inside, not home.
            if await crud_expedition_run.get_open_for_exploration(db_session, exploration.id) is None:
                await exploration_service.finalize_return(db_session, exploration.id)
                stats["completed"] += 1
                logger.info(f"Finalized returning exploration {exploration.id} for dweller {exploration.dweller_id}")
            return
        if not exploration.is_in_progress():
            return
        # Stopped at a road tollbooth: report the stop once, or detour once the player let the deadline pass.
        if exploration.pending_toll is not None:
            await tollbooth_service.attend(db_session, exploration.id)
            return
        await expedition_service.discover_sites(db_session, exploration.id)
        if exploration.is_returning():
            return
        # A paused encounter freezes the travel clock: never expire the run while the dweller is inside, or a long
        # site visit would force an early return.
        if exploration.paused_at is not None:
            return
    elif exploration.is_returning():
        if (
            exploration.return_time_remaining_seconds() <= 0
            and await crud_expedition_run.get_open_for_exploration(db_session, exploration.id) is None
        ):
            await exploration_service.finalize_return(db_session, exploration.id)
            stats["completed"] += 1
            logger.info(f"Finalized returning exploration {exploration.id} for dweller {exploration.dweller_id}")
        return

    # Spatial dispatch arrival is positional: the dweller reached its target.
    # Never while an encounter is open (dispatch parties cannot enter sites,
    # so this is a backstop, not a reachable branch).
    if (
        exploration.heading_degrees is not None
        and exploration.target_location_id is not None
        and exploration.is_active()
        and await exploration_service.has_arrived(db_session, exploration)
        and await crud_expedition_run.get_open_for_exploration(db_session, exploration.id) is None
    ):
        await resolve_dispatch_arrival(db_session, exploration.id, arrived=True)
        stats["returning"] += 1
        logger.info(f"Exploration {exploration.id} arrived; dweller {exploration.dweller_id} is clearing")
        return

    # Exploring is done: send the dweller home; loot and rewards wait for arrival.
    if exploration.time_remaining_seconds() <= 0:
        if exploration.is_dispatch_run():
            await resolve_dispatch_arrival(db_session, exploration.id)
        else:
            await exploration_service.start_return(db_session, exploration.id)
        stats["returning"] += 1
        logger.info(f"Exploration {exploration.id} finished; dweller {exploration.dweller_id} is returning home")
        return

    # A targeted dispatch suppresses random events entirely; it resolves once on arrival.
    if exploration.is_dispatch_run():
        return

    # While a site run is open, random events pause and `paused_at` freezes the journey clock, so the expiry branch
    # above cannot fire mid-run.
    if await crud_expedition_run.get_open_for_exploration(db_session, exploration.id) is not None:
        return

    # A full pack ends the trip early; the loot path only logs refusals, this phase owns the return.
    if exploration.is_active() and exploration.is_pack_full:
        await exploration_service.start_return(db_session, exploration.id, recalled=True)
        stats["returning"] += 1
        logger.info(f"Exploration {exploration.id} pack full; dweller {exploration.dweller_id} is returning home")
        return

    # Try to generate an event
    event_generated = exploration_service.generate_event(exploration)
    if event_generated:
        await exploration_service.process_event(db_session, exploration)
        stats["events_generated"] += 1


async def award_work_xp(db_session: AsyncSession, dweller, room, *, seconds_passed: int | None = None) -> WorkXpStats:
    """Award work XP for a window of game time and check for level-up.

    XP accrues per tick of game time, so a catch-up window pays what replaying it as live ticks would; the
    fraction short of a whole tick waits for a later window.
    """
    from app.services.leveling_service import leveling_service

    stats: WorkXpStats = {"xp_awarded": 0, "leveled_up": 0}

    window_seconds = game_config.game_loop.tick_interval if seconds_passed is None else seconds_passed
    if room.category != RoomTypeEnum.PRODUCTION or window_seconds <= 0:
        return stats

    # Base XP per tick
    xp_to_award = game_config.leveling.work_xp_per_tick

    # Efficiency bonus: if dweller has high matching SPECIAL
    if room.ability:
        dweller_stat = getattr(dweller, room.ability.value.lower(), 1)
        # If SPECIAL >= 7, give efficiency bonus
        if dweller_stat >= 7:
            xp_to_award = int(xp_to_award * game_config.leveling.work_efficiency_bonus)

    xp_to_award = max(0, math.floor(xp_to_award * window_seconds / game_config.game_loop.tick_interval + 1e-9))

    # Award XP (ensure it never goes negative)
    dweller.experience = max(0, dweller.experience + xp_to_award)
    db_session.add(dweller)
    stats["xp_awarded"] = xp_to_award

    # Check for level-up
    leveled_up, levels_gained = await leveling_service.check_level_up(db_session, dweller)
    if leveled_up:
        stats["leveled_up"] = levels_gained
        logger.info(f"Dweller {dweller} gained {levels_gained} level(s)! Now level {dweller.level}")
        await leveling_service.settle_level_up(
            db_session, dweller, old_level=dweller.level - levels_gained, levels_gained=levels_gained
        )

    return stats


async def process_dwellers(
    db_session: AsyncSession,
    vault_id: UUID,
    seconds_passed: int | None = None,
    *,
    boundary_advanced: bool = True,
    dry_seconds: dict[str, int] | None = None,
    rng: ModuleType = random,
) -> DwellersStats:
    """Process dweller updates for a vault.

    Graded deprivation (see ``game_tick/deprivation``) once the grace windows expire; work XP for production
    rooms, level-up checks, death checks (health <= 0).

    ``boundary_advanced`` is False when the resource phase rolled back: the next tick replays that same interval,
    so deprivation must not charge it now as well as then. ``dry_seconds`` is what the resource window measured
    each resource empty for; without it the whole elapsed window counts.
    """
    from app.core.enums import DeathCauseEnum, DwellerStatusEnum
    from app.services.exit_request_service import exit_request_service
    from app.services.family.death_service import death_service

    stats: DwellersStats = {
        "health_updated": 0,
        "leveled_up": 0,
        "xp_awarded": 0,
        "deaths": 0,
        "deprived": 0,
        "exit_requests_raised": 0,
    }

    try:
        # Get all dwellers in this vault
        dwellers = await crud_dweller.get_all_in_vault(db_session, vault_id)

        vault = await vault_crud.get(db_session, vault_id)
        state = await game_state_crud.get_by_vault_id(db_session, vault_id)
        if vault is not None and state is not None:
            window_ms = (seconds_passed or game_config.game_loop.tick_interval) * 1000 if boundary_advanced else 0
            deprivation = await apply_deprivation(
                db_session,
                vault,
                state,
                dwellers,
                window_ms,
                dry_ms=None if dry_seconds is None else {key: value * 1000 for key, value in dry_seconds.items()},
            )
            stats["deprived"] += deprivation.affected
            await _announce_deprivation(db_session, vault_id, deprivation)

        # Get all unique room IDs from working dwellers
        working_room_ids = {d.room_id for d in dwellers if d.status == DwellerStatusEnum.WORKING and d.room_id}

        # Batch fetch all rooms in one query
        rooms_map = {}
        if working_room_ids:
            rooms = await crud_room.get_by_ids(list(working_room_ids), db_session)
            rooms_map = {room.id: room for room in rooms}

        # A rolled-back resource window is replayed by the next tick, so it must not pay for itself twice.
        xp_window = 0
        if boundary_advanced:
            xp_window = game_config.game_loop.tick_interval if seconds_passed is None else seconds_passed

        # Process each dweller
        for dweller in dwellers:
            if dweller.is_dead:
                continue

            if dweller.health <= 0:
                await death_service.mark_as_dead(db_session, dweller, DeathCauseEnum.HEALTH, commit=False)
                stats["deaths"] += 1
                logger.info(f"Dweller {dweller.first_name} {dweller.last_name} died from health depletion")
                continue

            if dweller.status == DwellerStatusEnum.WORKING and dweller.room_id:
                room = rooms_map.get(dweller.room_id)
                if room:
                    dweller_stats = await award_work_xp(db_session, dweller, room, seconds_passed=xp_window)
                    stats["xp_awarded"] += dweller_stats["xp_awarded"]
                    stats["leveled_up"] += dweller_stats["leveled_up"]

        await progression_tick.process_state_progression(
            db_session, vault_id, seconds_passed=seconds_passed, dwellers=dwellers, rng=rng
        )
        stats["exit_requests_raised"] = len(
            await exit_request_service.sync_despair_requests(db_session, vault_id, commit=False)
        )
        await db_session.commit()
        # The phase commit is what makes the staged warnings durable; delivery has to follow it, never precede it.
        await notification_service.deliver_deferred_notifications(db_session)

    except SQLAlchemyError as e:
        logger.error(f"Database error processing dwellers for vault {vault_id}: {e}", exc_info=True)
        raise

    return stats


async def process_apprenticeships(db_session: AsyncSession, vault_id: UUID) -> ApprenticeStats:
    """Advance eligible youth apprentices by at most one SPECIAL point per tick."""
    from app.models.base import SPECIALModel
    from app.services.training_service import TrainingService

    stats: ApprenticeStats = {"active_count": 0, "stats_awarded": 0}
    apprentices = list(await crud_dweller.get_active_apprentices(db_session, vault_id))
    stats["active_count"] = len(apprentices)
    if not apprentices:
        return stats

    room_ids = {apprentice.room_id for apprentice in apprentices if apprentice.room_id is not None}
    rooms_by_id = {}
    if room_ids:
        rooms = await crud_room.get_by_ids(list(room_ids), db_session)
        rooms_by_id = {room.id: room for room in rooms}

    now = utcnow()
    for apprentice in apprentices:
        room = rooms_by_id.get(apprentice.room_id)
        if (
            apprentice.is_mature
            or room is None
            or room.category != RoomTypeEnum.PRODUCTION
            or room.ability != apprentice.apprentice_stat
        ):
            continue
        if apprentice.apprentice_stat is None or apprentice.apprentice_started_at is None:
            continue

        current_stat = SPECIALModel.get_stat(apprentice, apprentice.apprentice_stat)
        duration = TrainingService.calculate_training_duration(current_stat, room.tier, apprentice.age_group)
        if (now - apprentice.apprentice_started_at).total_seconds() < duration:
            continue

        if current_stat < game_config.training.special_stat_max:
            SPECIALModel.set_stat(apprentice, apprentice.apprentice_stat, current_stat + 1)
            stat_key = apprentice.apprentice_stat.value.lower()
            apprentice.apprentice_stat_gains = {
                **apprentice.apprentice_stat_gains,
                stat_key: apprentice.apprentice_stat_gains.get(stat_key, 0) + 1,
            }
            stats["stats_awarded"] += 1
        apprentice.apprentice_started_at = now
        db_session.add(apprentice)

    await db_session.flush()
    return stats


async def process_training(db_session: AsyncSession, vault_id: UUID) -> TrainingStats:
    """Process all active training sessions for a vault."""
    from app.crud import training as training_crud
    from app.utils.exceptions import ResourceConflictException

    stats: TrainingStats = {
        "sessions_updated": 0,
        "completed": 0,
        "active_count": 0,
    }

    try:
        from app.services.training_service import training_service

        if await training_service.resume_stranded(db_session, vault_id):
            await db_session.commit()

        # Get all active training sessions in this vault
        active_trainings = await training_crud.training.get_active_by_vault(db_session, vault_id)
        stats["active_count"] = len(active_trainings)

        # Batch-fetch all dwellers for these training sessions (N+1 optimization)
        dwellers_map = await training_crud.training.get_dwellers_for_trainings(db_session, active_trainings)

        # Capture ids before the sweep: recover_session expires the ORM instances.
        training_pairs = [(training.id, training.dweller_id) for training in active_trainings]
        for index, (training_id, dweller_id) in enumerate(training_pairs):
            training = active_trainings[index]
            if training.is_ready_to_complete():
                await db_session.commit()
                error = await guard_phase(
                    f"Error processing training {training_id}",
                    partial(
                        _process_single_training,
                        db_session,
                        stats,
                        dwellers_map,
                        training,
                        commit=True,
                    ),
                    catch=(SQLAlchemyError, ValueError, RuntimeError),
                    db_session=db_session,
                )
            else:
                error = await guard_phase(
                    f"Error processing training {training_id}",
                    partial(
                        _process_single_training,
                        db_session,
                        stats,
                        dwellers_map,
                        training,
                        commit=False,
                    ),
                    catch=(SQLAlchemyError, ValueError, RuntimeError),
                    db_session=db_session,
                    savepoint=True,
                )
            if error is not None:
                remaining = training_pairs[index + 1 :]
                await refresh_after_recovery(db_session, active_trainings[index + 1 :])
                await refresh_after_recovery(
                    db_session, [dwellers_map[dweller_id] for _, dweller_id in remaining if dweller_id in dwellers_map]
                )

        if stats["sessions_updated"]:
            await db_session.commit()

    except (SQLAlchemyError, ResourceNotFoundException, ResourceConflictException, VaultOperationException) as e:
        await recover_session(db_session)
        logger.error(f"Error loading training sessions for vault {vault_id}: {e}", exc_info=True)
        stats["error"] = str(e)

    return stats


async def _process_single_training(
    db_session, stats: TrainingStats, dwellers_map, training, *, commit: bool = True
) -> None:
    from app.services.training_service import training_service

    # Get pre-fetched dweller
    dweller = dwellers_map.get(training.dweller_id)

    # Update progress (this will auto-complete if ready)
    updated_training = await training_service.update_training_progress(
        db_session, training, dweller=dweller, commit=commit
    )

    stats["sessions_updated"] += 1

    # Check if it was completed
    if updated_training.is_completed():
        stats["completed"] += 1
        logger.info(
            f"Training completed: Dweller gained {updated_training.stat_being_trained.value} "
            f"(now {updated_training.target_stat_value})"
        )


async def process_happiness(db_session: AsyncSession, vault_id: UUID, seconds_passed: int) -> dict:
    """Process happiness updates for all dwellers in a vault."""
    # Happiness service handles its own errors internally, no wrapper needed
    return await happiness_service.update_vault_happiness(db_session, vault_id, seconds_passed)
