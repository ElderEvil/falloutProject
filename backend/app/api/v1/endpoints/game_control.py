"""Game control endpoints."""

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from redis.asyncio import Redis

from app.api.deps import (
    CurrentActiveUser,
    CurrentSuperuser,
    DBSession,
    get_redis_client,
    get_user_vault_or_403,
)
from app.api.tasks import (
    acquire_vault_tick_lock,
    generate_social_voice_line,
    release_vault_tick_lock,
)
from app.core.enums import IncidentType
from app.core.game_config import game_config
from app.models.vault import Vault
from app.schemas.incident import (
    DeleteIncidentsResponse,
    IncidentListResponse,
    IncidentRead,
    IncidentResponderRead,
    IncidentRespondersRequest,
    IncidentRespondersResponse,
    IncidentSpawnResponse,
    PauseResumeResponse,
    PendingIncidentOverflowRead,
)
from app.schemas.overflow import OverflowActionRequest, OverflowActionResponse
from app.schemas.population import PopulationSummary
from app.schemas.system import (
    GameBalanceResponse,
    GameStateResponse,
    PresenceResponse,
    VaultTickResponse,
    VaultVitalsHistoryResponse,
)
from app.services.combat.incident_service import incident_service
from app.services.game_loop_service import game_loop_service
from app.services.game_tick.family_tick import drain_pending_voice_events
from app.services.vault.population import summarize as summarize_population
from app.services.vault.vitals import get_history
from app.utils.exceptions import ResourceConflictException
from app.utils.serialize import serialize_optional_utc_datetime

router = APIRouter(prefix="/game", tags=["Game"])


@router.get("/balance", response_model=GameBalanceResponse)
async def get_game_balance_settings(_: CurrentActiveUser) -> GameBalanceResponse:
    """Get current game balance configuration (read-only)."""
    return GameBalanceResponse(
        game_loop=game_config.game_loop.model_dump(),
        incident={
            **game_config.incident.model_dump(),
            "difficulty_ranges": {
                incident_type.value: game_config.incident.get_difficulty_range(incident_type)
                for incident_type in IncidentType
            },
            "spawn_weights": {
                incident_type.value: weight
                for incident_type, weight in game_config.incident.get_spawn_weights().items()
            },
        },
        combat=game_config.combat.model_dump(),
        health=game_config.health.model_dump(),
        happiness=game_config.happiness.model_dump(),
        training=game_config.training.model_dump(),
        resource=game_config.resource.model_dump(),
        relationship=game_config.relationship.model_dump(),
        breeding=game_config.breeding.model_dump(),
        leveling=game_config.leveling.model_dump(),
        radio=game_config.radio.model_dump(),
        death={
            **game_config.death.model_dump(),
            "revival_cost_examples": {
                "level_1": game_config.death.calculate_revival_cost(1),
                "level_5": game_config.death.calculate_revival_cost(5),
                "level_10": game_config.death.calculate_revival_cost(10),
                "level_25": game_config.death.calculate_revival_cost(25),
                "level_50": game_config.death.calculate_revival_cost(50),
            },
        },
        dweller=game_config.dweller.model_dump(),
        exploration=game_config.exploration.model_dump(),
        rush=game_config.rush.model_dump(),
    )


@router.post("/vaults/{vault_id}/pause", response_model=PauseResumeResponse, status_code=200)
async def pause_vault(
    *,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
) -> PauseResumeResponse:
    """Pause the game loop for a vault."""
    game_state = await game_loop_service.pause_vault(db_session, vault.id)

    return PauseResumeResponse(
        message="Vault paused successfully",
        vault_id=str(vault.id),
        is_paused=game_state.is_paused,
        paused_at=serialize_optional_utc_datetime(game_state.paused_at),
    )


@router.post("/vaults/{vault_id}/resume", response_model=PauseResumeResponse, status_code=200)
async def resume_vault(
    *,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
) -> PauseResumeResponse:
    """Resume the game loop for a vault."""
    game_state = await game_loop_service.resume_vault(db_session, vault.id)

    return PauseResumeResponse(
        message="Vault resumed successfully",
        vault_id=str(vault.id),
        is_paused=game_state.is_paused,
        resumed_at=serialize_optional_utc_datetime(game_state.resumed_at),
    )


@router.post("/vaults/{vault_id}/presence", response_model=PresenceResponse, status_code=200)
async def record_presence(
    *,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
) -> PresenceResponse:
    """Stamp a visibility-gated vault-view heartbeat for incident spawn gating.

    The frontend calls this only while the vault overview is visible, so
    incidents spawn for watching players instead of background tabs.
    """
    game_state = await game_loop_service.record_presence(db_session, vault.id)

    return PresenceResponse(
        vault_id=str(vault.id),
        last_presence_at=serialize_optional_utc_datetime(game_state.last_presence_at),
    )


@router.get("/vaults/{vault_id}/game-state", response_model=GameStateResponse, status_code=200)
async def get_game_state(
    *,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
) -> dict[str, Any]:
    """Get current game state for a vault."""
    return await game_loop_service.get_vault_status(db_session, vault.id)


@router.get("/vaults/{vault_id}/vitals", response_model=VaultVitalsHistoryResponse, status_code=200)
async def get_vault_vitals_history(
    *,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
    window_hours: Annotated[int, Query(ge=1, le=24)] = 6,
) -> VaultVitalsHistoryResponse:
    """Return the bounded vitals series for a vault, oldest sample first."""
    return await get_history(db_session, vault.id, window_hours)


@router.get("/vaults/{vault_id}/population", response_model=PopulationSummary, status_code=200)
async def get_vault_population(
    *,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
) -> PopulationSummary:
    """Count the vault's living dwellers by age group, gender, race, rarity and status."""
    return await summarize_population(db_session, vault)


@router.get("/vaults/{vault_id}/incidents", response_model=IncidentListResponse, status_code=200)
async def list_incidents(
    *,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
) -> IncidentListResponse:
    """List all active incidents in a vault."""
    return await incident_service.get_active_incident_list(db_session, vault.id)


@router.get(
    "/vaults/{vault_id}/incidents/pending-overflow",
    response_model=list[PendingIncidentOverflowRead],
    status_code=200,
)
async def list_pending_incident_overflow(
    *,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
) -> list[PendingIncidentOverflowRead]:
    """List resolved incidents still holding loot for a take or sell decision."""
    return await incident_service.get_pending_overflow(db_session, vault.id)


@router.get("/vaults/{vault_id}/incidents/{incident_id}", response_model=IncidentRead, status_code=200)
async def get_incident(
    *,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    incident_id: UUID,
    db_session: DBSession,
) -> IncidentRead:
    """Get details of a specific incident."""
    return await incident_service.get_incident_read_for_vault(db_session, vault.id, incident_id)


@router.post(
    "/vaults/{vault_id}/tick", response_model=VaultTickResponse, response_model_exclude_unset=True, status_code=200
)
async def manual_tick(
    *,
    _: CurrentSuperuser,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
    redis: Annotated[Redis, Depends(get_redis_client)],
) -> dict[str, Any]:
    """Manually trigger a game tick for a vault.

    Superuser only: this runs the full production tick, so a vault owner must not
    be able to accelerate their own vault by calling it. It takes the same per-vault
    lease as the scheduled tick, because two overlapping ticks would both read the
    notification guard as clear and both open the same petition ping.
    """
    lease = await acquire_vault_tick_lock(redis, str(vault.id))
    if lease is None:
        msg = "A tick is already running for this vault."
        raise ResourceConflictException(detail=msg)
    try:
        result = await game_loop_service.process_vault_tick(db_session, vault.id)
    finally:
        await release_vault_tick_lock(redis, str(vault.id), lease)

    # The tick has committed: dispatch the voice-line work it recorded (the service layer
    # may not import the api layer, and the actor needs the committed journal row).
    for event_id in drain_pending_voice_events(vault.id):
        generate_social_voice_line.send(str(event_id))

    return {
        "message": "Manual tick processed successfully",
        **result,
    }


@router.post("/vaults/{vault_id}/incidents/{incident_id}/responders", response_model=IncidentRespondersResponse)
async def assign_incident_responders(
    *,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    incident_id: UUID,
    responders: IncidentRespondersRequest,
    db_session: DBSession,
) -> IncidentRespondersResponse:
    """Assign healthy adult dwellers to defend an active incident room."""
    incident = await incident_service.get_incident_for_vault(db_session, incident_id, vault.id)
    assigned = await incident_service.assign_responders(db_session, incident, responders.dweller_ids)
    return IncidentRespondersResponse(incident_id=incident.id, room_id=incident.room_id, assigned_dweller_ids=assigned)


@router.get("/vaults/{vault_id}/incidents/{incident_id}/team", response_model=list[IncidentResponderRead])
async def get_incident_team(
    *,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    incident_id: UUID,
    db_session: DBSession,
) -> list[IncidentResponderRead]:
    """Get the designated responder team for an incident."""
    return await incident_service.get_incident_team_read(db_session, incident_id, vault.id)


@router.post("/vaults/{vault_id}/incidents/{incident_id}/overflow/take", response_model=OverflowActionResponse)
async def take_incident_overflow_item(
    *,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    incident_id: UUID,
    request: OverflowActionRequest,
    db_session: DBSession,
) -> OverflowActionResponse:
    """Store one held incident item. 409 when storage is still full."""
    remaining = await incident_service.take_unclaimed_item(db_session, incident_id, vault.id, request.index)
    return OverflowActionResponse(unclaimed_loot=remaining)


@router.post("/vaults/{vault_id}/incidents/{incident_id}/overflow/sell", response_model=OverflowActionResponse)
async def sell_incident_overflow_item(
    *,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    incident_id: UUID,
    request: OverflowActionRequest,
    db_session: DBSession,
) -> OverflowActionResponse:
    """Sell one held incident item for caps. Needs no storage space."""
    caps, remaining = await incident_service.sell_unclaimed_item(db_session, incident_id, vault.id, request.index)
    return OverflowActionResponse(caps_granted=caps, unclaimed_loot=remaining)


@router.post("/vaults/{vault_id}/incidents/spawn", response_model=IncidentSpawnResponse, status_code=201)
async def spawn_debug_incident(
    *,
    _: CurrentSuperuser,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
    incident_type: IncidentType | None = None,
) -> IncidentSpawnResponse:
    """Manually spawn an incident for testing purposes.

    Superuser only: a spawned incident yields loot, XP and objective progress, so
    it is a debugging hook rather than a player action.

    If incident_type is not provided, a radscorpion incident will be spawned.
    """
    # Domain failures (404/409/400) are mapped once at the API boundary by domain_exception_handler.
    incident = await incident_service.spawn_incident(db_session, vault.id, incident_type)

    if not incident:
        raise HTTPException(status_code=400, detail="Failed to spawn incident. No occupied rooms available.")

    return IncidentSpawnResponse(
        message="Incident spawned successfully",
        vault_id=str(vault.id),
        incident_id=str(incident.id),
        type=incident.type.value,
        room_id=str(incident.room_id),
        difficulty=incident.difficulty,
    )


@router.delete("/vaults/{vault_id}/incidents", response_model=DeleteIncidentsResponse, status_code=200)
async def delete_all_incidents(
    *,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
    _user: CurrentSuperuser,
) -> DeleteIncidentsResponse:
    """Delete all incidents for a vault."""
    count = await incident_service.remove_vault_incidents(db_session, vault.id)

    return DeleteIncidentsResponse(
        message=f"Successfully deleted {count} incidents",
        vault_id=str(vault.id),
        deleted_count=count,
    )


@router.delete("/vaults/{vault_id}/incidents/{incident_id}", response_model=DeleteIncidentsResponse, status_code=200)
async def delete_incident(
    *,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    incident_id: UUID,
    db_session: DBSession,
    _user: CurrentSuperuser,
) -> DeleteIncidentsResponse:
    """Delete a specific incident."""
    # Verify incident belongs to vault
    incident = await incident_service.get_incident(db_session, incident_id)
    if not incident or incident.vault_id != vault.id:
        raise HTTPException(status_code=404, detail="Incident not found")

    success = await incident_service.remove_incident(db_session, incident_id)

    if not success:
        raise HTTPException(status_code=400, detail="Failed to delete incident")

    return DeleteIncidentsResponse(
        message="Incident deleted successfully",
        vault_id=str(vault.id),
        deleted_count=1 if success else 0,
    )
