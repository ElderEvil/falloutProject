"""Storage endpoints."""

import logging
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query

from app.api.deps import CurrentActiveUser, DBSession, get_user_vault_or_403
from app.schemas.rewards import (
    LunchboxOpened,
    LunchboxOpenRequest,
    PetCarrierOpened,
    PetCarrierOpenRequest,
)
from app.schemas.storage import (
    GearSuggestionRead,
    GearSuggestionsResponse,
    StorageItemsResponse,
    StorageMaintenanceRead,
    StorageSpaceResponse,
)
from app.schemas.vault import MedicalDistributionResponse, MedicalTransferRequest, MedicalTransferResponse
from app.services.equipment_suggestion_service import suggest_gear
from app.services.storage_service import storage_service

router = APIRouter(prefix="/storage", tags=["Storage"])
logger = logging.getLogger(__name__)


@router.get("/vault/{vault_id}/space")
async def get_storage_space(
    vault_id: UUID,
    db_session: DBSession,
    current_user: CurrentActiveUser,
) -> StorageSpaceResponse:
    """Get storage space information for a vault.

    Returns current used space, maximum space, available space, and utilization percentage.
    Requires vault ownership or superuser privileges.

    Returns:
        Storage space details including stimpack and radaway counts.

    Raises:
        HTTPException: 403 if user lacks access to the vault.
        HTTPException: 404 if storage not found for vault.
    """
    vault = await get_user_vault_or_403(vault_id, current_user, db_session)

    space = await storage_service.get_space(db_session, vault.id)

    logger.info(
        "Storage space queried",
        extra={
            "vault_id": str(vault_id),
            "user_id": str(current_user.id),
            "used_space": space.used_space,
            "max_space": space.max_space,
        },
    )

    return space


@router.get("/vault/{vault_id}/items")
async def get_storage_items(
    vault_id: UUID,
    db_session: DBSession,
    current_user: CurrentActiveUser,
) -> StorageItemsResponse:
    """Get all items in a vault's storage.

    Returns:
        Lists of weapons, outfits, junk, generic items, and pets in storage.

    Raises:
        AccessDeniedException: If the user lacks access to the vault.
        ResourceNotFoundException: If the vault has no storage row.
    """
    vault = await get_user_vault_or_403(vault_id, current_user, db_session)
    return await storage_service.get_items(db_session, vault)


@router.get("/vault/{vault_id}/gear-suggestions")
async def get_gear_suggestions(
    vault_id: UUID,
    db_session: DBSession,
    current_user: CurrentActiveUser,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
) -> GearSuggestionsResponse:
    """Rank unassigned weapons and outfits by the dweller who would gain the most.

    ``count`` covers every unassigned item that would improve someone; the expanded
    list is sorted by gain, then item name, and capped at ``limit``. Requires vault
    ownership or superuser privileges.

    Returns:
        The improving-item count and the best recipient for each listed item.

    Raises:
        AccessDeniedException: If the user lacks access to the vault.
    """
    vault = await get_user_vault_or_403(vault_id, current_user, db_session)
    count, suggestions = await suggest_gear(db_session, vault.id, limit=limit)
    return GearSuggestionsResponse(
        count=count,
        suggestions=[GearSuggestionRead.model_validate(suggestion) for suggestion in suggestions],
    )


@router.post("/vault/{vault_id}/medical/transfer")
async def transfer_medical_supplies(
    vault_id: UUID,
    request: MedicalTransferRequest,
    db_session: DBSession,
    current_user: CurrentActiveUser,
) -> MedicalTransferResponse:
    """Transfer medical supplies from vault storage to a dweller's inventory.

    Dwellers can carry max 15 stimpaks and 15 radaways each.
    Requires vault ownership or superuser privileges.

    Returns:
        Transfer result with updated quantities.

    Raises:
        HTTPException: 403 if user lacks access to the vault.
    """
    from app.services.vault_service import vault_service

    vault = await get_user_vault_or_403(vault_id, current_user, db_session)

    return await vault_service.transfer_medical_supplies(
        db_session=db_session,
        vault=vault,
        dweller_id=request.dweller_id,
        stimpaks=request.stimpaks,
        radaways=request.radaways,
    )


@router.post("/vault/{vault_id}/medical/distribute-recovery-supplies", response_model=MedicalDistributionResponse)
async def distribute_recovery_supplies(
    vault_id: UUID,
    db_session: DBSession,
    current_user: CurrentActiveUser,
) -> MedicalDistributionResponse:
    """Treat every irradiated in-vault dweller with RadAway then a Stimpack from vault storage.

    One-shot player action. Explorers and questers are excluded. Requires vault
    ownership or superuser privileges.
    """
    from app.services import medical_service

    vault = await get_user_vault_or_403(vault_id, current_user, db_session)

    return await medical_service.distribute_recovery_supplies(db_session, vault.id)


@router.post("/vault/{vault_id}/lunchbox/open", response_model=LunchboxOpened)
async def open_lunchbox(
    vault_id: UUID,
    request: LunchboxOpenRequest,
    db_session: DBSession,
    current_user: CurrentActiveUser,
) -> LunchboxOpened:
    """Open one unopened lunchbox and roll its contents into the vault.

    Returns:
        The rolled items and dweller revealed by the lunchbox.

    Raises:
        HTTPException: 403 if user lacks access to the vault.
        HTTPException: 404 for unknown, foreign-vault, or non-lunchbox rows.
        HTTPException: 409 when storage cannot fit the rolled contents.
    """
    from app.services.rewards import lunchbox

    vault = await get_user_vault_or_403(vault_id, current_user, db_session)

    opened = await lunchbox.open_lunchbox(db_session, vault.id, request.item_id)
    return LunchboxOpened.model_validate(opened)


@router.post("/vault/{vault_id}/pet-carrier/open", response_model=PetCarrierOpened)
async def open_pet_carrier(
    vault_id: UUID,
    request: PetCarrierOpenRequest,
    db_session: DBSession,
    current_user: CurrentActiveUser,
) -> PetCarrierOpened:
    """Open one pet carrier and add its rolled pet to storage.

    The carrier frees one slot and the pet takes one, so a full vault still opens.

    Raises:
        HTTPException: 403 if user lacks access to the vault.
        HTTPException: 404 for unknown, foreign-vault, or non-carrier rows.
        HTTPException: 400 when the pet catalog has no eligible pet.
    """
    from app.services.rewards import pet_carrier

    vault = await get_user_vault_or_403(vault_id, current_user, db_session)

    opened = await pet_carrier.open_pet_carrier(db_session, vault.id, request.item_id)
    return PetCarrierOpened.model_validate(opened)


@router.get("/vault/{vault_id}/maintenance")
async def get_storage_maintenance(
    vault_id: UUID,
    db_session: DBSession,
    current_user: CurrentActiveUser,
) -> StorageMaintenanceRead:
    """Read the vault's storage protection without running trials."""
    from app.services.storage_maintenance_service import summary

    vault = await get_user_vault_or_403(vault_id, current_user, db_session)
    return await summary(db_session, vault.id)
