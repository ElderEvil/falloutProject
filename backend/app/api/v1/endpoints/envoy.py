"""Envoy Terminal endpoints: signals, hails, filings and the effective knobs."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status

from app.api.deps import CurrentActiveUser, DBSession, get_user_vault_or_403
from app.core.game_config import game_config
from app.schemas.envoy import (
    EnvoyConfigRead,
    EnvoyDeclareWar,
    EnvoyFilingRead,
    EnvoyFilingRespond,
    EnvoyHailCreate,
    EnvoyRelationRead,
    EnvoySignalRead,
    EnvoyStakeDuelCreate,
    EnvoyTreatyCreate,
)
from app.schemas.pvp_duel import PvpDuelRead
from app.schemas.raid import RaidCreate, RaidRead
from app.services.envoy_service import envoy_service
from app.services.raid_service import raid_service


def require_vault_diplomacy() -> None:
    """Ships dark: 404 rather than 403 so the disabled feature does not advertise its shape."""
    if not game_config.features.vault_diplomacy:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not Found")


router = APIRouter(
    prefix="/vaults/{vault_id}/envoy",
    tags=["Envoy Terminal"],
    dependencies=[Depends(require_vault_diplomacy)],
)


@router.get("/signals", response_model=list[EnvoySignalRead])
async def list_envoy_signals(
    vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> list[EnvoySignalRead]:
    """List every live vault with this vault's relation and radio range."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await envoy_service.list_signals(db_session, vault_id, viewer=user)


@router.post("/hail", response_model=EnvoyFilingRead, status_code=status.HTTP_201_CREATED)
async def hail_vault(
    vault_id: UUID,
    body: EnvoyHailCreate,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> EnvoyFilingRead:
    """File a hail at one vault in radio range."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await envoy_service.hail(db_session, vault_id, target_vault_id=body.target_vault_id)


@router.post("/treaties", response_model=EnvoyFilingRead, status_code=status.HTTP_201_CREATED)
async def file_treaty(
    vault_id: UUID,
    body: EnvoyTreatyCreate,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> EnvoyFilingRead:
    """Offer an accord, compact or ceasefire to a vault you are in contact with."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await envoy_service.file_treaty(db_session, vault_id, target_vault_id=body.target_vault_id, kind=body.kind)


@router.post("/declare", response_model=EnvoyRelationRead, status_code=status.HTTP_201_CREATED)
async def declare_war(
    vault_id: UUID,
    body: EnvoyDeclareWar,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> EnvoyRelationRead:
    """Declare war on a vault you have met; a declaration takes no answer."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await envoy_service.declare_war(db_session, vault_id, target_vault_id=body.target_vault_id)


@router.post("/stake-duel", response_model=PvpDuelRead, status_code=status.HTTP_201_CREATED)
async def post_stake_duel(
    vault_id: UUID,
    body: EnvoyStakeDuelCreate,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> PvpDuelRead:
    """Wager caps on a bout against a belligerent; the server prices the stake and escrows it."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await envoy_service.post_stake_duel(
        db_session, vault_id, target_vault_id=body.target_vault_id, dweller_ids=body.dweller_ids
    )


@router.post("/raids", response_model=RaidRead, status_code=status.HTTP_201_CREATED)
async def launch_raid(
    vault_id: UUID,
    body: RaidCreate,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> RaidRead:
    """Send a party against a belligerent; the defence and the loot are frozen at launch."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await raid_service.create_raid(
        db_session, vault_id, target_vault_id=body.target_vault_id, dweller_ids=body.dweller_ids
    )


@router.get("/raids", response_model=list[RaidRead])
async def list_raids(
    vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> list[RaidRead]:
    """This vault's raids in both directions; due raids settle before the list is read."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await raid_service.list_raids(db_session, vault_id)


@router.post("/filings/{filing_id}/respond", response_model=EnvoyFilingRead)
async def respond_to_filing(
    vault_id: UUID,
    filing_id: UUID,
    body: EnvoyFilingRespond,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> EnvoyFilingRead:
    """Accept or refuse one filing addressed to this vault."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await envoy_service.respond(db_session, vault_id, filing_id, accept=body.accept)


@router.get("/log", response_model=list[EnvoyFilingRead])
async def list_filing_log(
    vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> list[EnvoyFilingRead]:
    """List this vault's filings in both directions, newest first."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await envoy_service.log(db_session, vault_id)


@router.get("/config", response_model=EnvoyConfigRead)
async def get_envoy_config(
    vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> EnvoyConfigRead:
    """Read the effective diplomacy knobs."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return envoy_service.config()
