"""Raid endpoints on the vault prefix: launch from the atlas, list both directions.

The war-raid engine lives in ``raid_service``; these routes are the atlas door to it. Launching
here is also the declaration of war, which is the one behavioural difference from the Envoy path.
"""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status

from app.api.deps import CurrentActiveUser, DBSession, get_user_vault_or_403
from app.core.game_config import game_config
from app.schemas.raid import RaidCreate, RaidRead, RaidReconRead
from app.services.raid_service import raid_service


def require_vault_diplomacy() -> None:
    """Ships dark: 404 rather than 403 so the disabled feature does not advertise its shape."""
    if not game_config.features.vault_diplomacy:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not Found")


router = APIRouter(
    prefix="/vaults/{vault_id}/raids",
    tags=["Vault Raids"],
    dependencies=[Depends(require_vault_diplomacy)],
)


@router.post("", response_model=RaidRead, status_code=status.HTTP_201_CREATED)
async def launch_raid(
    vault_id: UUID,
    body: RaidCreate,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> RaidRead:
    """Launch a raid against a vault found on the atlas; the raid declares the war."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await raid_service.create_raid(
        db_session,
        vault_id,
        target_vault_id=body.target_vault_id,
        dweller_ids=body.dweller_ids,
        declare_war=True,
    )


@router.get("", response_model=list[RaidRead])
async def list_raids(
    vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
    active_only: bool = False,
) -> list[RaidRead]:
    """Settle due raids and list both directions, optionally limited to travelling parties."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await raid_service.list_raids(db_session, vault_id, active_only=active_only)


@router.get("/{target_vault_id}/recon", response_model=RaidReconRead)
async def scout_raid_defence(
    vault_id: UUID,
    target_vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> RaidReconRead:
    """Estimate the guard strength of one discovered raid target."""
    vault = await get_user_vault_or_403(vault_id, user, db_session)
    return await raid_service.scout_defence(db_session, vault, target_vault_id, superuser=user.is_superuser)
