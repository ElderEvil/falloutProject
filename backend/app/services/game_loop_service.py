"""Main game loop coordinator for vault simulation."""

import asyncio
import logging
import random
from datetime import datetime, timedelta
from types import ModuleType
from uuid import UUID

from sqlalchemy import inspect
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import async_sessionmaker
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.game_config import game_config
from app.core.tick_profiling import tick_phase
from app.core.websocket_manager import manager as connection_manager
from app.crud import game_state_crud
from app.crud.dweller import dweller as dweller_crud
from app.crud.incident import incident_crud
from app.crud.vault import vault as vault_crud
from app.models.dweller import Dweller
from app.models.game_state import GameState
from app.models.relationship import Relationship
from app.models.vault import Vault
from app.options.pet_modifiers import pet_effect_for_name
from app.services import election_service, overseer_order_service
from app.services.combat.arena_service import arena_service
from app.services.game_tick import crafting_tick, dwellers_tick, family_tick, radio_tick, seeking_tick, storage_tick
from app.services.game_tick.guard import recover_session
from app.services.game_tick.tick_results import (
    AgeStats,
    ApprenticeStats,
    BreedingStats,
    CraftingStats,
    DwellersStats,
    EventsStats,
    ExplorationStats,
    GameTickResult,
    PregnancyStats,
    RadioStats,
    RelationshipsStats,
    TrainingStats,
    VaultTickResult,
)
from app.services.raid_service import raid_service
from app.services.resource_manager_service import ResourceManager
from app.services.vault.vitals import record_sample
from app.utils.exceptions import ResourceNotFoundException, VaultOperationException
from app.utils.time import as_naive_utc, utcnow

logger = logging.getLogger(__name__)

MAX_CONCURRENT_VAULT_TICKS = 4
MAX_RECENT_TICK_IDS = 8


class GameLoopService:
    """Main game loop coordinator."""

    def __init__(self):
        self.resource_manager = ResourceManager()
        self.logger = logging.getLogger(__name__)

    async def process_game_tick(
        self,
        session_maker: async_sessionmaker[AsyncSession],
        *,
        max_concurrency: int = MAX_CONCURRENT_VAULT_TICKS,
    ) -> GameTickResult:
        """Process a single game tick for all active vaults.

        Each vault runs on its own session, bounded by max_concurrency; expected failures isolate to that vault,
        unexpected errors re-raise only after every vault task settles.
        """
        stats: GameTickResult = {
            "vaults_processed": 0,
            "vaults_skipped": 0,
            "errors": 0,
            "total_time": 0,
        }

        start_time = utcnow()

        # Read plain IDs before spawning: recovering a failed vault expires every loaded ORM instance, so touching
        # vault attributes afterwards would lazy-load.
        async with session_maker() as db_session:
            active_vaults = await self._get_active_vaults(db_session)
            vault_ids = [vault.id for vault in active_vaults]

        self.logger.info(f"Processing game tick for {len(vault_ids)} vaults")

        semaphore = asyncio.Semaphore(max(1, max_concurrency))

        async def _process_vault(vault_id: UUID) -> bool:
            async with semaphore, session_maker() as db_session:
                try:
                    await self.process_vault_tick(db_session, vault_id)
                except (SQLAlchemyError, ResourceNotFoundException, VaultOperationException) as e:
                    await recover_session(db_session)
                    self.logger.error(f"Error processing vault {vault_id}: {e}", exc_info=True)
                    return False
                return True

        outcomes = await asyncio.gather(*(_process_vault(vault_id) for vault_id in vault_ids), return_exceptions=True)
        unexpected: list[tuple[UUID, BaseException]] = []
        for vault_id, outcome in zip(vault_ids, outcomes, strict=True):
            if isinstance(outcome, BaseException):
                unexpected.append((vault_id, outcome))
            elif outcome:
                stats["vaults_processed"] += 1
            else:
                stats["errors"] += 1

        # War raids are diplomacy content: while the feature ships dark, do not spend a
        # query per tick (or settle raids) for a surface no player can reach.
        if game_config.features.vault_diplomacy:
            # Raid settlement is vault-independent and must not wait for an Envoy visit.
            # It runs on its own session so a failed raid cannot poison a vault tick.
            try:
                async with session_maker() as raid_session:
                    resolved_raids = await raid_service.resolve_due(raid_session)
                    if resolved_raids:
                        self.logger.info("Settled %s war raid(s)", resolved_raids)
            except Exception:
                self.logger.exception("Raid settlement failed; will retry next tick")

        if unexpected:
            for vault_id, exc in unexpected[1:]:
                self.logger.error("Unexpected error processing vault %s", vault_id, exc_info=exc)
            raise unexpected[0][1]
        stats["total_time"] = (utcnow() - start_time).total_seconds()

        self.logger.info(
            f"Game tick completed: {stats['vaults_processed']} processed, "
            f"{stats['errors']} errors, {stats['total_time']:.2f}s"
        )

        return stats

    async def process_vault_tick(
        self, db_session: AsyncSession, vault_id: UUID, tick_id: str | None = None
    ) -> VaultTickResult:
        """Process a single tick for a specific vault."""
        with tick_phase("game_state"):
            # First-time creation can commit. Lock afterwards and reload past the identity
            # map so a waiting worker sees the winner's stocks, boundary and dispatch marker.
            game_state = await self._get_or_create_game_state(db_session, vault_id)
            await vault_crud.lock_for_update(db_session, vault_id)
            await db_session.refresh(game_state)

        recent_tick_ids = game_state.recent_tick_ids or []
        if tick_id is not None and tick_id in recent_tick_ids:
            self.logger.debug(f"Vault {vault_id} tick {tick_id} already completed, skipping duplicate")
            await db_session.commit()  # release the vault lock on this early exit
            return {"status": "duplicate"}

        # Skip if paused
        if game_state.is_paused:
            self.logger.debug(f"Vault {vault_id} is paused, skipping tick")
            await db_session.commit()  # release the vault lock on this early exit
            return {"status": "paused"}

        # Calculate time since last tick
        seconds_passed = game_state.calculate_offline_time()

        # Cap catch-up time to prevent abuse
        if seconds_passed > game_config.game_loop.max_offline_catchup:
            self.logger.warning(
                f"Vault {vault_id} offline time ({seconds_passed}s) exceeds max catch-up, "
                f"capping to {game_config.game_loop.max_offline_catchup}s"
            )
            seconds_passed = game_config.game_loop.max_offline_catchup

        # Use minimum tick interval if too little time has passed
        seconds_passed = max(seconds_passed, game_config.game_loop.tick_interval)

        results: VaultTickResult = {
            "vault_id": str(vault_id),
            "seconds_passed": seconds_passed,
            "updates": {},
        }

        window_start = game_state.last_tick_time  # the resources phase moves the boundary on
        boundary_advanced = True
        dry_seconds: dict[str, int] | None = None
        try:
            with tick_phase("resources"):
                resource_update, resource_events = await self.resource_manager.process_vault_resources(
                    db_session, vault_id, seconds_passed
                )
                dry_seconds = resource_events.dry_seconds
                with tick_phase("resources.persist"):
                    # commit=False keeps the vault row in this transaction: the resource window, the tick boundary and
                    # the dispatch marker then become durable together. A retry after the commit is a no-op, and a
                    # failure before it replays the interval without having banked the production from it.
                    await vault_crud.update(db_session, vault_id, resource_update, commit=False)

                    game_state.update_tick(seconds_passed)
                    if tick_id is not None:
                        game_state.recent_tick_ids = [*(game_state.recent_tick_ids or []), tick_id][
                            -MAX_RECENT_TICK_IDS:
                        ]
                    db_session.add(game_state)
                    await db_session.commit()

                with tick_phase("resources.events"):
                    await self.resource_manager.emit_production_events(vault_id, resource_events)
            with tick_phase("objective_refresh"):
                await self._refresh_objectives(db_session, vault_id, game_state)
            with tick_phase("quest_rotation"):
                await self._rotate_quests(db_session, vault_id, game_state)
            results["updates"]["resources"] = {
                "power": resource_update.power,
                "food": resource_update.food,
                "water": resource_update.water,
                "events": resource_events.model_dump(),
            }
        except (SQLAlchemyError, ResourceNotFoundException, VaultOperationException) as e:
            # Recover before the remaining phases: a poisoned session would fail every one of them, not just the
            # resource update. The rollback expires game_state, so reload it before the later phases read it.
            await recover_session(db_session)
            self.logger.error(f"Error updating resources for vault {vault_id}: {e}", exc_info=True)
            results["updates"]["resources"] = {"error": str(e)}
            game_state = await self._get_or_create_game_state(db_session, vault_id)
            # The tick boundary rolled back with the resource window, so the next tick replays this interval.
            # Deprivation must not charge it twice, and a window that never committed measured nothing.
            boundary_advanced = False
            dry_seconds = None

        # Incident combat runs on its own fast cadence (incident_tick actor), not here.

        with tick_phase("explorations"):
            results["updates"]["explorations"] = await self._process_explorations(db_session, vault_id)

        with tick_phase("dwellers"):
            results["updates"]["dwellers"] = await self._process_dwellers(
                db_session,
                vault_id,
                seconds_passed,
                boundary_advanced=boundary_advanced,
                dry_seconds=dry_seconds,
            )

        # Room-seeking runs between dwellers and happiness so a same-tick move is visible to the
        # co-location grouping and the ambient journal.
        with tick_phase("seeking"):
            results["updates"]["seeking"] = await seeking_tick.process_seeking(db_session, vault_id)
            # The seeking moves flush into the shared tick transaction; a later recoverable phase
            # (storage, vitals, arena) rolls that back and would silently undo them. Commit here,
            # as radio does, and let finish_seeking apply cooldowns only once the commit succeeds.
            await seeking_tick.finish_seeking(db_session, vault_id)

        with tick_phase("apprenticeships"):
            results["updates"]["apprenticeships"] = await self._process_apprenticeships(db_session, vault_id)

        with tick_phase("training"):
            results["updates"]["training"] = await self._process_training(db_session, vault_id)

        with tick_phase("crafting"):
            results["updates"]["crafting"] = await self._process_crafting(
                db_session, vault_id, game_state, seconds_passed
            )

        try:
            with tick_phase("storage"):
                results["updates"]["storage"] = await storage_tick.process_storage_maintenance(db_session, vault_id)
        except SQLAlchemyError, ResourceNotFoundException:
            await recover_session(db_session)
            self.logger.exception("Storage maintenance failed for vault %s", vault_id)
            results["updates"]["storage"] = {"checked": 0, "changed": 0}
            game_state = await self._get_or_create_game_state(db_session, vault_id)

        with tick_phase("happiness"):
            results["updates"]["happiness"] = await self._process_happiness(
                db_session, vault_id, seconds_passed, window_start
            )

        # After happiness so the recruitment rate reads the freshest value.
        with tick_phase("radio"):
            results["updates"]["radio"] = await self._process_radio(db_session, vault_id, seconds_passed)
            # The radio stages recruitment without committing and the payload already
            # reports it; commit so the best-effort sampler below cannot undo that.
            await db_session.commit()

        # Vaults 99 and 66; commits on its own under the vault row lock, so a retried tick never re-votes.
        try:
            with tick_phase("election"):
                results["updates"]["election"] = await election_service.hold_due_vote(db_session, vault_id)
        except SQLAlchemyError:
            await recover_session(db_session)
            self.logger.exception("Vault vote failed for vault %s", vault_id)
            game_state = await self._get_or_create_game_state(db_session, vault_id)

        # Best-effort sampling: a vitals failure must never abort the tick or reach its SSE payload.
        try:
            with tick_phase("vitals"):
                await record_sample(db_session, vault_id, game_state)
        except SQLAlchemyError:
            await recover_session(db_session)
            self.logger.exception("Vitals sampling failed for vault %s", vault_id)
            game_state = await self._get_or_create_game_state(db_session, vault_id)

        with tick_phase("breeding"):
            results["updates"]["breeding"] = await self._process_breeding(
                db_session, vault_id, seconds_passed=seconds_passed
            )
        # Family-phase recovery expires this instance; later events and SSE read it.
        if inspect(game_state, raiseerr=True).expired:
            await db_session.refresh(game_state)

        # Read only: arena_tick owns combat cadence. Recover before later phases.
        try:
            with tick_phase("arena"):
                results["updates"]["arena"] = await arena_service.get_tick_snapshot(db_session, vault_id)
        except SQLAlchemyError as exc:
            await recover_session(db_session)
            self.logger.exception("Error reading arena snapshot for vault %s", vault_id)
            results["updates"]["arena"] = {"rooms": [], "error": str(exc)}
            game_state = await self._get_or_create_game_state(db_session, vault_id)

        with tick_phase("events"):
            results["updates"]["events"] = await self._process_events(db_session, vault_id, seconds_passed, game_state)

        snapshot_ok = True
        try:
            with tick_phase("dweller_snapshot"):
                snapshot_rows = await dweller_crud.get_tick_snapshot(db_session, vault_id)
                results["updates"]["dweller_snapshot"] = [
                    {
                        "id": str(row.id),
                        "health": row.health,
                        "max_health": row.max_health,
                        "radiation": row.radiation,
                        "happiness": row.happiness,
                        "level": row.level,
                        "experience": row.experience,
                        "status": row.status.value,
                        "room_id": str(row.room_id) if row.room_id is not None else None,
                        "is_dead": row.is_dead,
                        "is_pregnant": bool(row.is_pregnant),
                        "effective_max_health": max(
                            1,
                            row.max_health
                            + (pet_effect_for_name(row.pet_name).max_health if row.pet_name else 0)
                            - max(0, row.radiation),
                        ),
                    }
                    for row in snapshot_rows
                ]
        except SQLAlchemyError:
            await recover_session(db_session)
            self.logger.exception("Error reading dweller snapshot for vault %s", vault_id)
            game_state = await self._get_or_create_game_state(db_session, vault_id)
            snapshot_ok = False
        except Exception:
            self.logger.exception("Failed to build dweller snapshot for vault %s", vault_id)
            snapshot_ok = False

        with tick_phase("tick_commit"):
            await db_session.commit()

        # After the commit: a client that refetches on this event must read the tick's state, not the pre-commit one.
        if snapshot_ok:
            try:
                with tick_phase("sse"):
                    await connection_manager.publish_sse(
                        vault_id,
                        "game_ticks",
                        {
                            "event_id": as_naive_utc(game_state.last_tick_time).isoformat(),
                            "type": "game_tick",
                            "vault_id": str(vault_id),
                            "results": results,
                        },
                    )
            except Exception:
                self.logger.exception(f"Failed to publish SSE tick for vault {vault_id}")

        # Production workers call process_vault_tick, not process_game_tick, so settle this
        # vault's due raids here while diplomacy is live. While it ships dark there is no
        # reachable raid and the per-tick lookup is pure cost.
        if game_config.features.vault_diplomacy:
            try:
                with tick_phase("raids"):
                    await raid_service.resolve_due_for_vault(db_session, vault_id)
            except Exception:
                await recover_session(db_session)
                self.logger.exception("Raid settlement failed for vault %s", vault_id)

        return results

    async def pause_vault(self, db_session: AsyncSession, vault_id: UUID) -> GameState:
        """Pause game loop for a specific vault."""
        game_state = await game_state_crud.pause(db_session, vault_id)
        self.logger.info(f"Vault {vault_id} paused")
        return game_state

    async def record_presence(self, db_session: AsyncSession, vault_id: UUID) -> GameState:
        """Stamp a visibility-gated vault-view heartbeat for spawn gating."""
        game_state = await game_state_crud.record_presence(db_session, vault_id)
        self.logger.debug(f"Vault {vault_id} presence ping")
        return game_state

    async def resume_vault(self, db_session: AsyncSession, vault_id: UUID) -> GameState:
        """Resume game loop for a specific vault."""
        game_state = await game_state_crud.get_or_create(db_session, vault_id)
        from app import crud

        # Share the maintenance storage lock before adjusting per-item clocks, and take the vault
        # row lock that start_order holds: schedule changes and bench scheduling must not race.
        # NO KEY UPDATE, not FOR UPDATE: the shift below inserts rows with an FK to the vault, and a
        # plain FOR UPDATE would fight the storage tick's FOR KEY SHARE and deadlock the resume.
        await crud.vault.lock_for_no_key_update(db_session, vault_id)
        await crud.storage.get_storage_by_vault_for_update(db_session, vault_id)
        await db_session.refresh(game_state, with_for_update=True)
        if game_state.is_paused and game_state.paused_at:
            from app.crud.training import training as training_crud

            resumed_at = utcnow()
            paused_for = resumed_at - game_state.paused_at
            # Every timed subsystem defers by the same span; a frozen clock must finish nothing.
            await crud.weapon.shift_trial_clocks(db_session, vault_id, paused_for, resumed_at)
            await crud.crafting_order.shift_completion_clocks(db_session, vault_id, paused_for, resumed_at)
            await training_crud.shift_completion_clocks(db_session, vault_id, paused_for, resumed_at)
            for incident in await incident_crud.get_active_by_vault(db_session, vault_id):
                # A held vault door counts down from the announcement, so its future start defers by the whole pause.
                announced_at = min(incident.start_time, incident.created_at or incident.start_time)
                paused_since = max(game_state.paused_at, announced_at)
                if resumed_at > paused_since:
                    incident.start_time += resumed_at - paused_since
                # The spread clock is clipped to its own start so a pre-pause spread keeps its remaining window.
                if incident.last_spread_time is not None:
                    spread_since = max(game_state.paused_at, incident.last_spread_time)
                    if resumed_at > spread_since:
                        incident.last_spread_time += resumed_at - spread_since
                db_session.add(incident)
            # The election term is game time too: a paused ballot must not come due on resume.
            await election_service.shift_election_clock(db_session, vault_id, paused_for)
            await overseer_order_service.shift_order_clock(db_session, vault_id, paused_for)
        game_state = await game_state_crud.resume(db_session, vault_id)
        self.logger.info(f"Vault {vault_id} resumed")
        return game_state

    async def get_vault_status(self, db_session: AsyncSession, vault_id: UUID) -> dict:
        """Get current game loop status for a vault."""
        game_state = await self._get_or_create_game_state(db_session, vault_id)

        return {
            "vault_id": str(vault_id),
            "is_active": game_state.is_active,
            "is_paused": game_state.is_paused,
            "paused_at": game_state.paused_at if game_state.is_paused else None,
            "total_game_time": game_state.total_game_time,
            "last_tick_time": as_naive_utc(game_state.last_tick_time).isoformat(),
            "offline_time": game_state.calculate_offline_time(),
        }

    async def _get_active_vaults(self, db_session: AsyncSession) -> list[Vault]:
        """Vaults due a tick: every round while played, every idle_tick_interval while idle, none once abandoned.

        An idle tick covers its elapsed time (seconds_passed); an abandoned vault resumes on the owner's return with
        the max_offline_catchup cap, like any other absence.
        """
        config = game_config.game_loop
        now = utcnow()
        # Half a round of slack: last_tick_time is stamped a moment after dispatch.
        idle_tick_before = now - timedelta(seconds=config.idle_tick_interval - config.tick_interval // 2)
        active_game_states = await game_state_crud.get_due(
            db_session,
            idle_since=now - timedelta(hours=config.idle_after_hours),
            frozen_since=now - timedelta(days=config.frozen_after_days),
            idle_tick_before=idle_tick_before,
        )
        if not active_game_states:
            return []

        # Then get the corresponding vaults
        vault_ids = [gs.vault_id for gs in active_game_states]
        return list(await vault_crud.get_by_ids(vault_ids, db_session))

    async def get_active_vault_ids(self, db_session: AsyncSession) -> list[UUID]:
        """Return the IDs of vaults with an active, unpaused game state."""
        return [vault.id for vault in await self._get_active_vaults(db_session)]

    async def _get_or_create_game_state(self, db_session: AsyncSession, vault_id: UUID) -> GameState:
        """Get existing game state or create a new one."""
        return await game_state_crud.get_or_create(db_session, vault_id)

    async def _refresh_objectives(self, db_session: AsyncSession, vault_id: UUID, game_state: GameState) -> None:
        from app.services.progression.objectives.refresh_service import ensure_current_objectives

        try:
            await ensure_current_objectives(db_session, vault_id)
        except Exception:
            await recover_session(db_session)
            self.logger.exception("Objective refresh failed for vault %s; will retry next tick", vault_id)
            await db_session.refresh(game_state)

    async def _rotate_quests(self, db_session: AsyncSession, vault_id: UUID, game_state: GameState) -> None:
        from app.services.progression.quests.rotation import ensure_current_quest_rotation

        try:
            await ensure_current_quest_rotation(db_session, vault_id)
        except Exception:
            await recover_session(db_session)
            self.logger.exception("Quest rotation failed for vault %s; will retry next tick", vault_id)
            await db_session.refresh(game_state)

    async def _process_explorations(self, db_session: AsyncSession, vault_id: UUID) -> ExplorationStats:
        """Process all active explorations for a vault."""
        return await dwellers_tick.process_explorations(db_session, vault_id)

    async def _process_dwellers(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        seconds_passed: int | None = None,
        *,
        boundary_advanced: bool = True,
        dry_seconds: dict[str, int] | None = None,
        rng: ModuleType = random,
    ) -> DwellersStats:
        """Process dweller updates for a vault."""
        return await dwellers_tick.process_dwellers(
            db_session,
            vault_id,
            seconds_passed,
            boundary_advanced=boundary_advanced,
            dry_seconds=dry_seconds,
            rng=rng,
        )

    async def _process_apprenticeships(self, db_session: AsyncSession, vault_id: UUID) -> ApprenticeStats:
        """Advance eligible youth apprentices by at most one SPECIAL point per tick."""
        return await dwellers_tick.process_apprenticeships(db_session, vault_id)

    async def _process_training(self, db_session: AsyncSession, vault_id: UUID) -> TrainingStats:
        """Process all active training sessions for a vault."""
        return await dwellers_tick.process_training(db_session, vault_id)

    async def _process_crafting(
        self, db_session: AsyncSession, vault_id: UUID, game_state: GameState, seconds_passed: int
    ) -> CraftingStats:
        """Check the workshop crafting queue when the authoritative tick cadence is due."""
        return await crafting_tick.process_crafting(
            db_session,
            vault_id,
            total_game_time=game_state.total_game_time,
            seconds_passed=seconds_passed,
        )

    async def _process_happiness(
        self, db_session: AsyncSession, vault_id: UUID, seconds_passed: int, window_start: datetime | None = None
    ) -> dict:
        """Process happiness updates for all dwellers in a vault."""
        return await dwellers_tick.process_happiness(db_session, vault_id, seconds_passed, window_start)

    async def _process_radio(self, db_session: AsyncSession, vault_id: UUID, seconds_passed: int) -> RadioStats:
        """Roll the radio's passive recruitment and beacon risk for a vault."""
        return await radio_tick.process_radio(db_session, vault_id, seconds_passed=seconds_passed)

    async def _process_events(
        self, db_session: AsyncSession, vault_id: UUID, seconds_passed: int, game_state: GameState | None = None
    ) -> EventsStats:
        """Fire weighted random vault events (raider scout, resource cache, wanderer)."""
        return await family_tick.process_events(db_session, vault_id, seconds_passed, game_state, rng=random)

    async def _fetch_existing_relationships(
        self, db_session: AsyncSession, dweller_ids: set[UUID]
    ) -> list[Relationship]:
        """Batch fetch all relationships for a set of dweller IDs."""
        return await family_tick.fetch_existing_relationships(db_session, dweller_ids)

    def _build_relationships_map(self, relationships: list[Relationship]) -> dict[tuple[UUID, UUID], Relationship]:
        """Build a bidirectional lookup map for relationships."""
        return family_tick.build_relationships_map(relationships)

    async def _update_pair_affinity(
        self,
        db_session: AsyncSession,
        dweller1: Dweller,
        dweller2: Dweller,
        relationships_map: dict[tuple[UUID, UUID], Relationship],
        new_relationships: list[tuple[Relationship, int]],
        *,
        ambient_changes: list[tuple[UUID, UUID, int, Relationship]] | None = None,
        ticks: int = 1,
    ) -> int:
        """Update affinity for a pair of dwellers, creating relationship if needed."""
        return await family_tick.update_pair_affinity(
            db_session,
            dweller1,
            dweller2,
            relationships_map,
            new_relationships,
            ambient_changes=ambient_changes,
            ticks=ticks,
        )

    async def _create_new_relationships(
        self, db_session: AsyncSession, new_relationships: list[tuple[Relationship, int]]
    ) -> int:
        """Bulk create new relationships and update their affinity."""
        return await family_tick.create_new_relationships(db_session, new_relationships)

    async def _update_room_relationships(
        self, db_session: AsyncSession, vault_id: UUID, *, ticks: int = 1
    ) -> RelationshipsStats:
        """Update relationship affinity for dwellers sharing living quarters."""
        return await family_tick.update_room_relationships(self, db_session, vault_id, ticks=ticks)

    async def _update_apart_relationships(
        self,
        db_session: AsyncSession,
        processed_pairs: set[tuple[UUID, UUID]],
        relationships_map: dict[tuple[UUID, UUID], Relationship],
        dwellers_by_id: dict[UUID, Dweller],
        *,
        ticks: int = 1,
    ) -> int:
        """Decay affinity for pairs that did not share a room this tick."""
        return await family_tick.update_apart_relationships(
            db_session, processed_pairs, relationships_map, dwellers_by_id, ticks=ticks
        )

    async def _process_pregnancies_and_births(self, db_session: AsyncSession, vault_id: UUID) -> PregnancyStats:
        """Check for conception and process due pregnancies."""
        return await family_tick.process_pregnancies_and_births(db_session, vault_id)

    async def _age_children(self, db_session: AsyncSession, vault_id: UUID) -> AgeStats:
        """Age children to adults if they're ready."""
        return await family_tick.age_children(db_session, vault_id)

    async def _process_breeding(
        self, db_session: AsyncSession, vault_id: UUID, *, seconds_passed: int = 0
    ) -> BreedingStats:
        """Process relationships and breeding for a vault."""
        return await family_tick.process_breeding(self, db_session, vault_id, seconds_passed=seconds_passed)

    async def process_vault_breeding(self, db_session: AsyncSession, vault_id: UUID) -> BreedingStats:
        """Process relationships and breeding for one vault on demand.

        Public entry point for callers outside the tick (e.g. the breeding
        endpoint); delegates to the same phase the tick runs.
        """
        return await self._process_breeding(db_session, vault_id)


# Global instance
game_loop_service = GameLoopService()
