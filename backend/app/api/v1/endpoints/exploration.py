"""Exploration endpoints."""

from collections.abc import Sequence
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query

from app.api.deps import (
    CurrentActiveUser,
    CurrentSuperuser,
    DBSession,
    get_user_vault_or_403,
    verify_exploration_access,
)
from app.models.exploration import Exploration
from app.schemas.expedition import (
    AvailableSiteView,
    ExpeditionEnterRequest,
    ExpeditionResolveRequest,
    SiteRoomView,
)
from app.schemas.exploration import (
    ExpeditionDispatchRequest,
    ExplorationCompleteResponse,
    ExplorationPartyMemberRead,
    ExplorationProgress,
    ExplorationRead,
    ExplorationReadShort,
    ExplorationRedirectRequest,
    ExplorationSendRequest,
    HeadingSuggestion,
    PendingOverflowRead,
    RoutePreview,
    TollboothAnswerRequest,
)
from app.schemas.overflow import OverflowActionRequest, OverflowActionResponse
from app.services.exploration.expedition import expedition_service
from app.services.exploration.rewards_service import rewards_service
from app.services.exploration.tollbooths import tollbooth_service
from app.services.exploration_service import exploration_service

router = APIRouter(prefix="/explorations", tags=["Exploration"])


@router.post("/send", response_model=ExplorationRead)
async def send_dweller_to_wasteland(
    request: ExplorationSendRequest,
    vault_id: Annotated[UUID, Query()],
    user: CurrentActiveUser,
    db_session: DBSession,
) -> Exploration:
    """The single departure boundary: one roster, optional destination.

    `target_location_id` present → travel and clear a known place (party allowed);
    absent → roam (exactly one dweller). Roster/branch validation lives in the
    service; the endpoint only maps the request.

    Raises:
        ValidationException: If the roster is empty/oversized, or a dweller cannot be sent.
    """
    await get_user_vault_or_403(vault_id, user, db_session)
    roster = list(request.dweller_ids or ([request.dweller_id] if request.dweller_id else []))
    return await exploration_service.depart(
        db_session,
        vault_id=vault_id,
        dweller_ids=roster,
        target_location_id=request.target_location_id,
        duration=request.duration,
        stimpaks=request.stimpaks,
        radaways=request.radaways,
        heading_degrees=request.heading_degrees,
    )


@router.post("/dispatch", response_model=ExplorationRead)
async def dispatch_dweller(
    request: ExpeditionDispatchRequest,
    vault_id: Annotated[UUID, Query()],
    user: CurrentActiveUser,
    db_session: DBSession,
) -> Exploration:
    """Send a party to a map point: clear it, or trade with it (issue 1493).

    Returns:
        ExplorationRead: The created targeted exploration.

    Raises:
        ResourceNotFoundException: If a dweller or the location is unknown to this vault.
        ValidationException: If a dweller cannot go or the point cannot be cleared.
    """
    await get_user_vault_or_403(vault_id, user, db_session)
    return await exploration_service.dispatch(
        db_session,
        vault_id=vault_id,
        dweller_ids=request.dweller_ids,
        location_id=request.location_id,
        stimpaks=request.stimpaks,
        radaways=request.radaways,
        purpose=request.purpose,
    )


@router.get("/suggest-heading", response_model=HeadingSuggestion)
async def suggest_heading(
    vault_id: Annotated[UUID, Query()],
    seed: Annotated[str, Query(min_length=1)],
    user: CurrentActiveUser,
    db_session: DBSession,
    duration: Annotated[int, Query(ge=1, le=24)] = 4,
) -> HeadingSuggestion:
    """Suggest a heading for an auto departure; null when the vault has no map placement."""
    await get_user_vault_or_403(vault_id, user, db_session)
    heading = await exploration_service.suggest_heading(db_session, vault_id, duration=duration, seed=seed)
    return HeadingSuggestion(heading_degrees=heading)


@router.get("/route-preview", response_model=RoutePreview)
async def preview_route(
    vault_id: Annotated[UUID, Query()],
    location_id: Annotated[UUID, Query()],
    user: CurrentActiveUser,
    db_session: DBSession,
    exploration_id: Annotated[UUID | None, Query()] = None,
) -> RoutePreview:
    """The way a dispatch (or, with exploration_id, a redirect) to a known place would go, and its hours."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await exploration_service.preview_route(db_session, vault_id, location_id, exploration_id)


@router.get("/vault/{vault_id}", response_model=list[ExplorationReadShort])
async def list_explorations_by_vault(
    vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
    active_only: bool = True,
) -> Sequence[Exploration]:
    """List all explorations for a vault.

    Returns:
        list[ExplorationReadShort]: List of explorations.
    """
    await get_user_vault_or_403(vault_id, user, db_session)
    return await exploration_service.list_for_vault(db_session, vault_id, active_only=active_only)


@router.get("/vault/{vault_id}/{exploration_id}/party", response_model=list[ExplorationPartyMemberRead])
async def get_exploration_party(
    vault_id: UUID,
    exploration_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> list[ExplorationPartyMemberRead]:
    """Get the dispatch party assigned to an exploration (empty for a free-roam run).

    Returns:
        list[ExplorationPartyMemberRead]: Party members in slot order.

    Raises:
        ResourceNotFoundException: If the exploration is unknown or belongs to another vault.
    """
    await get_user_vault_or_403(vault_id, user, db_session)
    return await exploration_service.get_party(db_session, vault_id, exploration_id)


@router.get("/vault/{vault_id}/pending-overflow", response_model=list[PendingOverflowRead])
async def list_pending_overflow(
    vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> list[PendingOverflowRead]:
    """List overflow loot that still needs a take or sell decision."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await rewards_service.get_pending_overflow(db_session, vault_id)


@router.get("/{exploration_id}", response_model=ExplorationRead)
async def get_exploration(
    exploration_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> Exploration:
    """Get detailed information about an exploration.

    Returns:
        ExplorationRead: Exploration details.
    """
    await verify_exploration_access(exploration_id, user, db_session)
    return await exploration_service.get_exploration(db_session, exploration_id)


@router.get("/{exploration_id}/progress", response_model=ExplorationProgress)
async def get_exploration_progress(
    exploration_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> ExplorationProgress:
    """Get current progress of an exploration.

    Returns:
        ExplorationProgress: Current exploration progress.
    """
    await verify_exploration_access(exploration_id, user, db_session)
    return await exploration_service.get_exploration_progress(db_session, exploration_id)


@router.post("/{exploration_id}/recall", response_model=ExplorationCompleteResponse)
async def recall_dweller(
    exploration_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> ExplorationCompleteResponse:
    """Recall a dweller early from exploration.

    Returns:
        ExplorationCompleteResponse: Exploration data and partial rewards.

    Raises:
        ValidationException: If the exploration cannot be recalled.
    """
    await verify_exploration_access(exploration_id, user, db_session)
    exploration, rewards = await exploration_service.recall_exploration_with_data(db_session, exploration_id)
    return ExplorationCompleteResponse(
        exploration=exploration,
        rewards_summary=rewards.model_dump() if rewards else None,
    )


@router.post("/{exploration_id}/redirect", response_model=ExplorationRead)
async def redirect_dweller(
    exploration_id: UUID,
    request: ExplorationRedirectRequest,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> Exploration:
    """Steer a solo explorer under way toward a known clearable map point, or a roamer onto a new heading.

    Raises:
        ResourceNotFoundException: If the exploration or the location is unknown to this vault.
        ValidationException: If the run cannot be steered, or the point cannot be cleared now.
    """
    await verify_exploration_access(exploration_id, user, db_session)
    return await exploration_service.redirect(
        db_session, exploration_id, location_id=request.location_id, heading_degrees=request.heading_degrees
    )


@router.post("/{exploration_id}/tollbooth", response_model=ExplorationRead)
async def answer_tollbooth(
    exploration_id: UUID,
    request: TollboothAnswerRequest,
    vault_id: Annotated[UUID, Query()],
    user: CurrentActiveUser,
    db_session: DBSession,
) -> Exploration:
    """Answer a road tollbooth stop: pay the toll, fight the gang, or detour around it.

    Raises:
        ResourceNotFoundException: If the exploration is unknown to this vault.
        ResourceConflictException: If the explorer is not stopped at a tollbooth.
        ValidationException: If the vault cannot pay the toll.
    """
    await get_user_vault_or_403(vault_id, user, db_session)
    await verify_exploration_access(exploration_id, user, db_session)
    return await tollbooth_service.answer(db_session, vault_id, exploration_id, request.booth_id, request.choice)


@router.post("/{exploration_id}/complete", response_model=ExplorationCompleteResponse)
async def complete_exploration(
    exploration_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> ExplorationCompleteResponse:
    """Complete an exploration and collect rewards.

    Returns:
        ExplorationCompleteResponse: Exploration data and full rewards.

    Raises:
        ValidationException: If the exploration cannot be completed.
    """
    await verify_exploration_access(exploration_id, user, db_session)
    exploration, rewards = await exploration_service.complete_exploration_with_data(db_session, exploration_id)
    return ExplorationCompleteResponse(
        exploration=exploration,
        rewards_summary=rewards.model_dump() if rewards else None,
    )


@router.post("/{exploration_id}/overflow/take", response_model=OverflowActionResponse)
async def take_overflow_item(
    exploration_id: UUID,
    request: OverflowActionRequest,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> OverflowActionResponse:
    """Store one unclaimed overflow item. 409 when storage is still full."""
    await verify_exploration_access(exploration_id, user, db_session)
    remaining = await rewards_service.take_unclaimed_item(db_session, exploration_id, request.index)
    return OverflowActionResponse(unclaimed_loot=remaining)


@router.post("/{exploration_id}/overflow/sell", response_model=OverflowActionResponse)
async def sell_overflow_item(
    exploration_id: UUID,
    request: OverflowActionRequest,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> OverflowActionResponse:
    """Sell one unclaimed overflow item for caps. Needs no storage space."""
    await verify_exploration_access(exploration_id, user, db_session)
    caps, remaining = await rewards_service.sell_unclaimed_item(db_session, exploration_id, request.index)
    return OverflowActionResponse(caps_granted=caps, unclaimed_loot=remaining)


@router.post("/{exploration_id}/overflow/sell-bulk", response_model=OverflowActionResponse)
async def sell_overflow_bulk(
    exploration_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> OverflowActionResponse:
    """Sell all junk and common-rarity gear in the overflow list for caps.

    Rare and legendary gear stays held, so a full vault can clear clutter in one click.
    """
    await verify_exploration_access(exploration_id, user, db_session)
    caps, remaining = await rewards_service.sell_unclaimed_bulk(db_session, exploration_id)
    return OverflowActionResponse(caps_granted=caps, unclaimed_loot=remaining)


@router.post("/{exploration_id}/generate_event", response_model=ExplorationRead)
async def generate_event(
    exploration_id: UUID,
    user: CurrentActiveUser,
    _: CurrentSuperuser,
    db_session: DBSession,
) -> Exploration:
    """Manually trigger event generation for an exploration.

    Superuser only: this forces an event roll the player would otherwise wait for,
    so it is a debugging hook rather than a player action.

    Returns:
        ExplorationRead: Updated exploration with generated event.

    Raises:
        ValidationException: If event generation fails.
    """
    await verify_exploration_access(exploration_id, user, db_session)
    return await exploration_service.process_event_for_exploration(db_session, exploration_id)


@router.post("/{exploration_id}/site/enter", response_model=SiteRoomView)
async def enter_expedition_site(
    exploration_id: UUID,
    request: ExpeditionEnterRequest,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> SiteRoomView:
    """Enter an expedition site on an active exploration.

    Returns:
        SiteRoomView: The first room and its node prompt.
    """
    await verify_exploration_access(exploration_id, user, db_session)
    return await expedition_service.enter_run(db_session, exploration_id, request.site_id)


@router.get("/{exploration_id}/site/available", response_model=list[AvailableSiteView])
async def list_available_expedition_sites(
    exploration_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> list[AvailableSiteView]:
    """List expedition sites the dweller may currently enter (level + anti-farm gates)."""
    await verify_exploration_access(exploration_id, user, db_session)
    return await expedition_service.list_available_sites(db_session, exploration_id)


@router.get("/{exploration_id}/site", response_model=SiteRoomView | None)
async def get_expedition_site(
    exploration_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> SiteRoomView | None:
    """Get the open expedition run view, or null when there is none (reconnect-safe)."""
    await verify_exploration_access(exploration_id, user, db_session)
    return await expedition_service.current_view(db_session, exploration_id)


@router.post("/{exploration_id}/site/resolve", response_model=SiteRoomView)
async def resolve_expedition_node(
    exploration_id: UUID,
    request: ExpeditionResolveRequest,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> SiteRoomView:
    """Resolve the current site room node and advance.

    Returns:
        SiteRoomView: The next room view (or the finished run view).
    """
    await verify_exploration_access(exploration_id, user, db_session)
    return await expedition_service.resolve_node(db_session, exploration_id, request)


@router.post("/{exploration_id}/site/retreat", response_model=SiteRoomView)
async def retreat_expedition_site(
    exploration_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> SiteRoomView:
    """Abandon the expedition run at a room boundary; room loot is kept."""
    await verify_exploration_access(exploration_id, user, db_session)
    return await expedition_service.retreat_run(db_session, exploration_id)
