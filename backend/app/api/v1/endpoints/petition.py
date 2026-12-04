"""Petition endpoints: the derived open case and its ruling."""

from uuid import UUID

from fastapi import APIRouter

from app.api.deps import CurrentActiveUser, DBSession, get_user_vault_or_403
from app.schemas.petition import (
    PetitionCaseRead,
    PetitionOptionRead,
    PetitionRuleRequest,
    PetitionRulingRead,
)
from app.services.petition_service import PetitionCase, petition_service

router = APIRouter(prefix="/petition", tags=["Petition"])


def _case_read(case: PetitionCase) -> PetitionCaseRead:
    return PetitionCaseRead(
        relationship_id=case.relationship_id,
        requester_id=case.requester_id,
        subject_id=case.subject_id,
        tier=case.tier,
        quote=case.quote,
        options=[
            PetitionOptionRead(
                key=option.key,
                label=option.label,
                detail=option.detail,
                cost_caps=option.cost_caps,
            )
            for option in case.options
        ],
    )


@router.get("/vault/{vault_id}", response_model=PetitionCaseRead | None)
async def get_open_petition(
    vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> PetitionCaseRead | None:
    """Return the vault's open petition, or null when no pair qualifies."""
    await get_user_vault_or_403(vault_id, user, db_session)
    case = await petition_service.get_open_case(db_session, vault_id)
    return None if case is None else _case_read(case)


@router.post("/vault/{vault_id}/rule", response_model=PetitionRulingRead)
async def rule_petition(
    vault_id: UUID,
    payload: PetitionRuleRequest,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> PetitionRulingRead:
    """Rule on the open petition; a stale pair is refused with 409."""
    await get_user_vault_or_403(vault_id, user, db_session)
    ruling = await petition_service.rule(db_session, vault_id, payload.relationship_id, payload.option_key)
    return PetitionRulingRead.model_validate(ruling)
