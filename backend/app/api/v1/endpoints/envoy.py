"""Envoy Terminal endpoints: signals, hails, filings and the effective knobs."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response, status
from redis.asyncio import Redis

from app.api.deps import CurrentActiveUser, DBSession, get_redis_client, get_user_vault_or_403
from app.core.game_config import game_config
from app.schemas.envoy import (
    EnvoyConfigRead,
    EnvoyDeclareWar,
    EnvoyFilingRead,
    EnvoyFilingRespond,
    EnvoyHailCreate,
    EnvoyRelationRead,
    EnvoySignalRead,
    EnvoyTreatyCreate,
    HolotapeCreate,
    HolotapeRead,
    RadioCode,
    RadioContact,
)
from app.schemas.raid import RaidCreate, RaidDefenceRead, RaidRead
from app.services import holotape_service as holotapes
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


@router.post("/radio-code")
async def issue_radio_code(
    vault_id: UUID, user: CurrentActiveUser, db_session: DBSession, redis: Annotated[Redis, Depends(get_redis_client)]
) -> RadioCode:
    """Replace the vault's private ten-minute invitation."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await envoy_service.invite(db_session, redis, vault_id)


@router.post("/find")
async def find_radio_contact(
    vault_id: UUID,
    body: RadioCode,
    user: CurrentActiveUser,
    db_session: DBSession,
    redis: Annotated[Redis, Depends(get_redis_client)],
) -> RadioContact:
    """Preview the invite owner without opening a line."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await envoy_service.find(db_session, redis, vault_id, body.code)


@router.post("/hail", response_model=EnvoyFilingRead, status_code=status.HTTP_201_CREATED)
async def hail_vault(
    vault_id: UUID,
    body: EnvoyHailCreate,
    redis: Annotated[Redis, Depends(get_redis_client)],
    user: CurrentActiveUser,
    db_session: DBSession,
) -> EnvoyFilingRead:
    """Send a hail to a nearby vault or the owner of a private code."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await envoy_service.hail(
        db_session, vault_id, target_vault_id=body.target_vault_id, redis=redis, radio_code=body.radio_code
    )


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


@router.get("/defence", response_model=RaidDefenceRead)
async def preview_raid_defence(
    vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> RaidDefenceRead:
    """Preview this vault's guards for the next raid."""
    vault = await get_user_vault_or_403(vault_id, user, db_session)
    return await raid_service.preview_defence(db_session, vault)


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


@router.post("/holotapes", status_code=204)
async def leave_holotape(
    vault_id: UUID,
    body: HolotapeCreate,
    user: CurrentActiveUser,
    db_session: DBSession,
    redis: Annotated[Redis, Depends(get_redis_client)],
) -> None:
    """Leave a voice message on an open radio line."""
    source = await get_user_vault_or_403(vault_id, user, db_session)
    await holotapes.deliver(db_session, redis, source, body)


@router.get("/holotapes", response_model=list[HolotapeRead])
async def read_holotapes(
    response: Response,
    vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
    redis: Annotated[Redis, Depends(get_redis_client)],
) -> list[HolotapeRead]:
    """List the vault's private voice messages."""
    await get_user_vault_or_403(vault_id, user, db_session)
    response.headers["Cache-Control"] = "private, no-store"
    return await holotapes.inbox(redis, vault_id)


@router.delete("/holotapes/{tape_id}", status_code=204)
async def erase_holotape(
    vault_id: UUID,
    tape_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
    redis: Annotated[Redis, Depends(get_redis_client)],
) -> None:
    """Erase one voice message."""
    await get_user_vault_or_403(vault_id, user, db_session)
    await holotapes.erase(redis, vault_id, tape_id)
