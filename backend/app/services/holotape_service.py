"""Authorize radio relay delivery and attach the authenticated sender."""

from uuid import UUID, uuid4

from redis.asyncio import Redis
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import VaultRelationStatus
from app.crud import holotape
from app.crud.user import user as user_crud
from app.crud.vault import vault as vault_crud
from app.crud.vault_relation import vault_relation as relations
from app.models.vault import Vault
from app.schemas.envoy import HolotapeCreate, HolotapeRead
from app.utils.exceptions import ResourceConflictException
from app.utils.time import utcnow


async def deliver(db: AsyncSession, redis: Redis, source: Vault, body: HolotapeCreate) -> None:
    vault_id = body.target_vault_id
    line = await relations.get_pair(db, vault_id=source.id, other_vault_id=vault_id, for_update=True)
    if (
        source.id == vault_id
        or not line
        or line.status not in {VaultRelationStatus.CONTACT, VaultRelationStatus.ACCORD, VaultRelationStatus.COMPACT}
    ):
        raise ResourceConflictException(detail="Open a friendly radio line before sending a holotape.")
    await vault_crud.get(db, vault_id)
    sender = await user_crud.get(db, source.user_id)
    tape = HolotapeRead(
        id=uuid4(),
        sender=sender.username,
        from_vault_id=source.id,
        from_number=source.number,
        recorded_at=utcnow(),
        pcm=body.pcm,
    )
    await holotape.insert(redis, vault_id, sender.id, tape)


async def inbox(redis: Redis, vault_id: UUID) -> list[HolotapeRead]:
    tapes = await holotape.inbox(redis, vault_id)
    return sorted(tapes, key=lambda tape: tape.recorded_at, reverse=True)


async def erase(redis: Redis, vault_id: UUID, tape_id: UUID) -> None:
    await holotape.erase(redis, vault_id, tape_id)
