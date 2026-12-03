"""Overseer endpoints: seat a dweller in the chair, or clear it."""

from uuid import UUID

from fastapi import APIRouter

from app.api.deps import CurrentActiveUser, DBSession, get_user_vault_or_403
from app.schemas.overseer import OverseerAppointRequest, OverseerRead
from app.services.overseer_service import appoint, authority, recall

router = APIRouter(prefix="/overseer", tags=["Overseer"])


@router.post("/vault/{vault_id}", response_model=OverseerRead)
async def appoint_overseer(
    vault_id: UUID,
    payload: OverseerAppointRequest,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> OverseerRead:
    """Seat a living adult of this vault; re-appointing the holder is a no-op."""
    vault = await get_user_vault_or_403(vault_id, user, db_session)
    dweller = await appoint(db_session, vault, payload.dweller_id)
    return OverseerRead(dweller_id=dweller.id, name=dweller.display_name, authority=authority(dweller))


@router.delete("/vault/{vault_id}", status_code=204)
async def recall_overseer(
    vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> None:
    """Clear the chair; recalling an empty chair is a no-op."""
    vault = await get_user_vault_or_403(vault_id, user, db_session)
    await recall(db_session, vault)
