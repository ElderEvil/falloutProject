"""Radio relay voice mail. Each of five slots expires independently after 24 hours."""

from uuid import UUID, uuid4

from redis.asyncio import Redis
from redis.exceptions import WatchError
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import VaultRelationStatus
from app.crud.user import user as user_crud
from app.crud.vault import vault as vault_crud
from app.crud.vault_relation import vault_relation as relations
from app.models.vault import Vault
from app.schemas.envoy import HolotapeCreate, HolotapeRead
from app.utils.exceptions import NotFoundException, ResourceConflictException
from app.utils.time import utcnow


def _slots(vault_id: UUID) -> list[str]:
    return [f"vault:tapes:{vault_id}:{i}" for i in range(5)]


async def inbox(redis: Redis, vault_id: UUID) -> list[HolotapeRead]:
    values = await redis.mget(_slots(vault_id))
    tapes = [HolotapeRead.model_validate_json(value) for value in values if value]
    return sorted(tapes, key=lambda tape: tape.recorded_at, reverse=True)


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
    cooldown = f"vault:tape-cooldown:{vault_id}:{sender.id}"
    slots = _slots(vault_id)
    # A concurrent send or an erase must not race the free-slot decision.
    async with redis.pipeline() as pipe:
        await pipe.watch(cooldown, *slots)
        if await pipe.exists(cooldown):
            raise ResourceConflictException(detail="Wait 30 seconds between holotapes.")
        values = await pipe.mget(slots)
        if None not in values:
            raise ResourceConflictException(detail="This vault's holotape inbox is full.")
        tape = HolotapeRead(
            id=uuid4(),
            sender=sender.username,
            from_vault_id=source.id,
            from_number=source.number,
            recorded_at=utcnow(),
            pcm=body.pcm,
        )
        pipe.multi()
        pipe.set(slots[values.index(None)], tape.model_dump_json(), ex=86400)
        pipe.set(cooldown, "1", ex=30)
        try:
            await pipe.execute()
        except WatchError as exc:
            raise ResourceConflictException(detail="The inbox changed. Try again.") from exc


async def erase(redis: Redis, vault_id: UUID, tape_id: UUID) -> None:
    slots = _slots(vault_id)
    async with redis.pipeline() as pipe:
        await pipe.watch(*slots)
        for slot, value in zip(slots, await pipe.mget(slots), strict=True):
            if value and HolotapeRead.model_validate_json(value).id == tape_id:
                pipe.multi()
                pipe.delete(slot)
                try:
                    await pipe.execute()
                except WatchError as exc:
                    raise ResourceConflictException(detail="The inbox changed. Refresh and try again.") from exc
                return
    raise NotFoundException(detail="This holotape has expired or was erased.")
