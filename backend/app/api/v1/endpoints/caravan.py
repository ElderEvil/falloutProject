"""Visiting-caravan endpoints: the trader's page at the vault and its shelf."""

from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.deps import DBSession, get_user_vault_or_403
from app.models.vault import Vault
from app.schemas.caravan import CaravanVisitBuyRead, CaravanVisitBuyRequest, CaravanVisitStateRead
from app.services.caravan import visit_service

router = APIRouter(prefix="/vaults/{vault_id}/caravan", tags=["caravan"])


@router.get("", response_model=CaravanVisitStateRead)
async def get_caravan(
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
) -> CaravanVisitStateRead:
    """Who is in town (or next), the shelf with remaining counts, and when the caravan returns."""
    return await visit_service.state(db_session, vault)


@router.post("/buy", response_model=CaravanVisitBuyRead)
async def buy_from_caravan(
    request: CaravanVisitBuyRequest,
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
) -> CaravanVisitBuyRead:
    """Buy a quantity of one SKU from the trader in town; caps leave, the item is granted."""
    return await visit_service.buy(db_session, vault, request.item_name, request.quantity)
