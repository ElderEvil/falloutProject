"""Overseer endpoints: seat a dweller in the chair, or clear it."""

from uuid import UUID

from fastapi import APIRouter

from app.api.deps import CurrentActiveUser, DBSession, get_user_vault_or_403
from app.schemas.overseer import (
    OverseerAppointRequest,
    OverseerCandidateRead,
    OverseerOrderRequest,
    OverseerOrdersRead,
    OverseerRead,
)
from app.services import overseer_order_service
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


@router.get("/vault/{vault_id}/candidates", response_model=list[OverseerCandidateRead])
async def get_overseer_candidates(
    vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> list[OverseerCandidateRead]:
    """Every adult who may take the chair and what each would bring; a self-governed vault is refused with 400."""
    vault = await get_user_vault_or_403(vault_id, user, db_session)
    return await overseer_order_service.candidates(db_session, vault)


@router.delete("/vault/{vault_id}", status_code=204)
async def recall_overseer(
    vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> None:
    """Clear the chair; recalling an empty chair is a no-op."""
    vault = await get_user_vault_or_403(vault_id, user, db_session)
    await recall(db_session, vault)


@router.post("/vault/{vault_id}/order", response_model=OverseerOrdersRead)
async def issue_order(
    vault_id: UUID,
    payload: OverseerOrderRequest,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> OverseerOrdersRead:
    """Give today's order; a changed chair, a paused vault or a second order in a day is refused with 409."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await overseer_order_service.issue(db_session, vault_id, payload.order_key, payload.overseer_id)
