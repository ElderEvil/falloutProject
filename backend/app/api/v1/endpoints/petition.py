"""Petition endpoints: the derived board and its rulings."""

from uuid import UUID

from fastapi import APIRouter

from app.api.deps import CurrentActiveUser, DBSession, get_user_vault_or_403
from app.core.game_config import game_config
from app.schemas.overseer import OverseerRead
from app.schemas.petition import (
    PetitionBoardRead,
    PetitionCaseRead,
    PetitionOptionRead,
    PetitionRuleRequest,
    PetitionRulingRead,
)
from app.services import election_service, overseer_order_service
from app.services.overseer_service import authority, seat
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
        neglected_ticks=case.neglected_ticks,
    )


@router.get("/vault/{vault_id}", response_model=PetitionBoardRead)
async def get_petition_board(
    vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> PetitionBoardRead:
    """Return the board: capacity, the seated Overseer, and up to that many open cases."""
    vault = await get_user_vault_or_403(vault_id, user, db_session)
    overseer, capacity = await seat(db_session, vault)
    cases = await petition_service.get_open_cases(db_session, vault_id, limit=capacity)
    return PetitionBoardRead(
        capacity=capacity,
        grace_ticks=game_config.relationship.petition_grace_ticks,
        souring_decays_affinity=game_config.relationship.neglected_case_affinity_decay > 0,
        overseer=None
        if overseer is None
        else OverseerRead(dweller_id=overseer.id, name=overseer.display_name, authority=authority(overseer)),
        cases=[_case_read(case) for case in cases],
        election=election_service.election_state(vault),
        assembly=election_service.assembly_state(vault),
        orders=await overseer_order_service.orders_state(db_session, vault),
    )


@router.post("/vault/{vault_id}/rule", response_model=PetitionRulingRead)
async def rule_petition(
    vault_id: UUID,
    payload: PetitionRuleRequest,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> PetitionRulingRead:
    """Rule on one open case; a pair outside the board is refused with 409."""
    await get_user_vault_or_403(vault_id, user, db_session)
    ruling = await petition_service.rule(db_session, vault_id, payload.relationship_id, payload.option_key)
    return PetitionRulingRead.model_validate(ruling)
