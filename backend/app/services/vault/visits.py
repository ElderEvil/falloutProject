"""One expiring guest pass per vault. Replacing the pass invalidates the previous link."""

import secrets
from uuid import UUID

from redis.asyncio import Redis
from sqlmodel.ext.asyncio.session import AsyncSession

from app.crud.room import room as room_crud
from app.crud.vault import vault as vault_crud
from app.schemas.vault import VaultPass, VaultVisitRead, VisitRoomRead
from app.utils.exceptions import NotFoundException
from app.utils.room_assets import get_room_image_url


def _key(vault_id: UUID) -> str:
    return f"vault:visit:{vault_id}"


async def invite(redis: Redis, vault_id: UUID) -> VaultPass:
    guest = VaultPass(token=secrets.token_urlsafe(32))
    await redis.set(_key(vault_id), guest.token, ex=3600)
    return guest


async def revoke(redis: Redis, vault_id: UUID) -> None:
    await redis.delete(_key(vault_id))


async def visit(db_session: AsyncSession, redis: Redis, vault_id: UUID, guest: VaultPass) -> VaultVisitRead:
    expected = await redis.get(_key(vault_id))
    if not isinstance(expected, str) or not secrets.compare_digest(expected, guest.token):
        raise NotFoundException(detail="This vault invitation is invalid or has expired.")
    # Burn only on a match: a wrong guess must not let a stranger destroy the owner's live link.
    await redis.delete(_key(vault_id))
    vault = await vault_crud.get(db_session, vault_id)
    rooms = await room_crud.get_all_by_vault(db_session, vault_id)
    return VaultVisitRead(
        number=vault.number,
        rooms=[
            VisitRoomRead(
                name=room.name,
                category=room.category,
                tier=room.tier,
                size=room.size or room.size_min,
                coordinate_x=room.coordinate_x,
                coordinate_y=room.coordinate_y,
                room_style=room.room_style,
                image_url=get_room_image_url(room.name, room.tier, room.size or room.size_min, room.room_style),
            )
            for room in rooms
            if room.coordinate_x is not None and room.coordinate_y is not None
        ],
    )
