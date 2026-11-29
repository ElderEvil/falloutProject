"""Vault Radio Hour — broadcast news endpoints."""

from uuid import UUID

from fastapi import APIRouter

from app.api.deps import CurrentActiveUser, DBSession, get_user_vault_or_403
from app.schemas.broadcast import BroadcastRead
from app.services.broadcast_service import get_or_create_daily, regenerate, vault_stats_from_db

router = APIRouter(tags=["Vault Radio Hour"])


@router.get("/vaults/{vault_id}/radio-news", response_model=BroadcastRead)
async def get_vault_radio_news(
    vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> BroadcastRead:
    """Return today's broadcast, generating it once if none exists for the UTC day.

    Requires a radio room; a vault without one returns 404.
    """
    vault = await get_user_vault_or_403(vault_id, user, db_session)
    return await get_or_create_daily(
        db_session,
        vault_id,
        vault_data=vault_stats_from_db(vault),
    )


@router.post("/vaults/{vault_id}/radio-news/regenerate", response_model=BroadcastRead)
async def regenerate_vault_radio_news(
    vault_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
) -> BroadcastRead:
    """Render a new manual broadcast for a vault with a radio room, rate-limited to three per UTC day.

    A vault without a radio room returns 404.
    """
    vault = await get_user_vault_or_403(vault_id, user, db_session)
    return await regenerate(
        db_session,
        vault_id,
        vault_data=vault_stats_from_db(vault),
    )
