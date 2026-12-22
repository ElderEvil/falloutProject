"""World event endpoints — the vault-scoped view of the server-wide co-op event."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status

from app.api.deps import CurrentActiveUser, DBSession, get_user_vault_or_403
from app.core.game_config import game_config
from app.schemas.world_event import WorldEventRead
from app.services.world_event_service import world_event_service


def require_world_events() -> None:
    """Ships dark: the feature flag gates the API, not just the nav entry.

    404 rather than 403 — a disabled feature should not advertise its shape. With the flag off the
    lifecycle tick still finishes and pays the running week, but starts no new one.
    """
    if not game_config.features.world_events:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not Found")


router = APIRouter(
    prefix="/vaults/{vault_id}/world-event",
    tags=["World Event"],
    dependencies=[Depends(require_world_events)],
)


@router.get("", response_model=WorldEventRead)
async def get_world_event(
    vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> WorldEventRead:
    """Return the running week, the shared bounty, this vault's standing and next week."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await world_event_service.get_state(db_session, vault_id)
