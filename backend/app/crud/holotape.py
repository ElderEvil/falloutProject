"""Radio relay voice mail. Each of five slots expires independently after 24 hours."""

from uuid import UUID

from redis.asyncio import Redis
from redis.exceptions import WatchError

from app.schemas.envoy import HolotapeRead
from app.utils.exceptions import NotFoundException, ResourceConflictException


def _slots(vault_id: UUID) -> list[str]:
    return [f"vault:tapes:{vault_id}:{i}" for i in range(5)]


async def inbox(redis: Redis, vault_id: UUID) -> list[HolotapeRead]:
    values = await redis.mget(_slots(vault_id))
    return [HolotapeRead.model_validate_json(value) for value in values if value]


async def insert(redis: Redis, vault_id: UUID, sender_id: UUID, tape: HolotapeRead) -> None:
    cooldown = f"vault:tape-cooldown:{vault_id}:{sender_id}"
    slots = _slots(vault_id)
    # A concurrent send or an erase must not race the free-slot decision.
    async with redis.pipeline() as pipe:
        await pipe.watch(cooldown, *slots)
        if await pipe.exists(cooldown):
            raise ResourceConflictException(detail="Wait 30 seconds between holotapes.")
        values = await pipe.mget(slots)
        if None not in values:
            raise ResourceConflictException(detail="This vault's holotape inbox is full.")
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
