"""Incident tick orchestration: per-vault processing and the advisory-locked fan-out."""

from __future__ import annotations

import logging
from datetime import timedelta
from typing import TYPE_CHECKING

from sqlalchemy.exc import SQLAlchemyError

from app.core import db_locks
from app.core.game_config import game_config
from app.crud import game_state_crud
from app.crud.incident import incident_crud
from app.crud.room import room as room_crud
from app.crud.vault import vault as vault_crud
from app.models.game_state import USER_ONLINE_TIMEOUT_SECONDS
from app.services.combat import incident_spawning
from app.services.notification_service import notification_service
from app.utils.exceptions import ResourceNotFoundException
from app.utils.time import utcnow

if TYPE_CHECKING:
    from uuid import UUID

    from sqlmodel.ext.asyncio.session import AsyncSession

    from app.models.game_state import GameState
    from app.services.combat.incident_service import IncidentService

logger = logging.getLogger(__name__)


async def process_vault_incidents(
    service: IncidentService,
    db_session: AsyncSession,
    vault_id: UUID,
    seconds_passed: int,
    game_state: GameState | None = None,
) -> dict:
    """Process one vault's incidents: spawn check, combat rounds, spreading, caps.

    Runs on its own fast tick (``incident_tick`` actor), independent of the
    60-second game loop, so combat gives live feedback.
    """
    stats = {"spawned": 0, "processed": 0, "resolved": 0, "active_count": 0, "caps_earned": 0}

    try:
        if game_state is None:
            game_state = await game_state_crud.get_by_vault_id(db_session, vault_id)

        vault = await vault_crud.get_or_none(db_session, vault_id, include_deleted=True)
        if vault is None or incident_spawning.is_spawning_disabled(vault):
            return stats

        active_incidents = await incident_crud.get_active_by_vault(db_session, vault_id)
        stats["active_count"] = len(active_incidents)

        if game_state and game_state.is_paused:
            return stats

        # Incidents do not punish players for time away from the vault.
        if game_state and not game_state.is_user_online():
            return stats

        for reserved in active_incidents:
            if reserved.combat_progress or reserved.start_time > utcnow():
                continue
            pending_event = await incident_crud.get_pending_event(db_session, reserved.id)
            if pending_event is not None:
                room = await room_crud.get(db_session, reserved.room_id)
                await incident_spawning.activate_incident(db_session, reserved, vault, room, pending_event)
                stats["spawned"] += 1
        if game_state and game_state.is_paused:
            return stats

        # Capacity shortages can outlive a fight; retry independently of active incidents.
        from app.services.hazard_team_service import hazard_team_service

        for finished in await incident_crud.get_pending_responder_returns(db_session, vault_id):
            await hazard_team_service.return_dispatched_responders(db_session, finished)

        if await service.should_spawn_incident(db_session, vault_id, seconds_passed, game_state):
            new_incident = await service.spawn_incident(db_session, vault_id)
            if new_incident:
                stats["spawned"] += 1
                logger.info(f"Spawned new incident {new_incident.type} in vault {vault_id}")

        # A newly spawned incident can pause the vault before any existing fight advances.
        if game_state and game_state.is_paused:
            return stats

        total_caps_earned = 0

        for incident in active_incidents:
            try:
                result = await service.process_incident(
                    db_session, incident, min(seconds_passed, game_config.game_loop.tick_interval)
                )

                if result.skipped:
                    continue

                stats["processed"] += 1

                if result.caps_earned > 0:
                    total_caps_earned += result.caps_earned

                await db_session.refresh(incident)
                if incident.status.value in ("resolved", "failed"):
                    stats["resolved"] += 1
                    logger.info(f"Incident {incident.id} auto-resolved with status {incident.status}")
                    # Return both player-selected and automatic responders.
                    returned = await hazard_team_service.return_dispatched_responders(db_session, incident)
                    if returned:
                        await db_session.commit()

            except (SQLAlchemyError, ValueError, RuntimeError) as e:
                notification_service.discard_deferred_notifications(db_session)
                from app.services.leveling_service import leveling_service

                leveling_service.discard_deferred_level_ups(db_session)
                # A failed statement leaves the session unusable, which would fail
                # every later incident in this tick rather than just this one.
                await db_session.rollback()
                logger.error(f"Error processing incident {incident.id}: {e}", exc_info=True)

        if total_caps_earned > 0:
            from app.services.vault_service import vault_service

            vault = await vault_crud.get(db_session, vault_id)
            if vault:
                await vault_service.deposit_caps(db_session=db_session, vault_obj=vault, amount=total_caps_earned)
                stats["caps_earned"] = total_caps_earned
                logger.info(f"Awarded {total_caps_earned} caps to vault {vault_id} from incidents")

    except (SQLAlchemyError, ResourceNotFoundException) as e:  # TODO: Should it be here?
        # Recover before the next vault: a poisoned session would fail every
        # remaining vault in this tick.
        await db_session.rollback()
        logger.error(f"Error managing incidents for vault {vault_id}: {e}", exc_info=True)
        stats["error"] = str(e)

    return stats


async def process_all_vaults_incidents(
    service: IncidentService, db_session: AsyncSession, seconds_passed: int
) -> dict:  # TODO: Must be tested for performance
    """Process incidents for every active vault (fast-tick entry point).

    A PostgreSQL advisory lock serializes execution across workers. The lock rides
    its own connection for the whole tick, so the per-round commits cannot move it
    to a connection that would unlock nothing.
    """
    async with db_locks.hold_advisory_lock(db_session, "incident-tick") as acquired:
        if not acquired:
            return {"vaults": 0, "spawned": 0, "resolved": 0}

        try:
            # Offline and paused vaults return before any work, so skip them in the query.
            active_since = utcnow() - timedelta(seconds=USER_ONLINE_TIMEOUT_SECONDS)
            vault_ids = await vault_crud.get_ids_with_live_player(db_session, active_since)

            totals = {"vaults": len(vault_ids), "spawned": 0, "resolved": 0}
            for vault_id in vault_ids:
                stats = await process_vault_incidents(service, db_session, vault_id, seconds_passed)
                totals["spawned"] += stats["spawned"]
                totals["resolved"] += stats["resolved"]
        except Exception:
            # Leave the session clean before propagating; the lock no longer
            # depends on this transaction, so the rollback is only hygiene.
            await db_session.rollback()
            raise
        else:
            return totals
