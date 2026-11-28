"""Row access for war raids; all rules live in raid_service."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import func
from sqlalchemy.orm import selectinload
from sqlmodel import col, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import RaidStatus
from app.crud.base import CRUDBase
from app.models.dweller import Dweller
from app.models.raid import Raid
from app.models.room import Room


class CRUDRaid(CRUDBase[Raid, None, None]):
    """Raids plus the room and participant lookups the service needs."""

    async def get_for_update(self, db_session: AsyncSession, raid_id: UUID) -> Raid | None:
        result = await db_session.execute(
            select(self.model)
            .where(self.model.id == raid_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def list_for_vault(self, db_session: AsyncSession, vault_id: UUID) -> list[Raid]:
        result = await db_session.execute(
            select(self.model)
            .where((self.model.attacker_vault_id == vault_id) | (self.model.defender_vault_id == vault_id))
            .order_by(col(self.model.created_at).desc())
        )
        return list(result.scalars().all())

    async def list_due_for_vault(self, db_session: AsyncSession, vault_id: UUID, now: datetime) -> list[Raid]:
        result = await db_session.execute(
            select(self.model).where(
                self.model.status == RaidStatus.TRAVELLING,
                self.model.resolves_at <= now,
                (self.model.attacker_vault_id == vault_id) | (self.model.defender_vault_id == vault_id),
            )
        )
        return list(result.scalars().all())

    async def list_due(self, db_session: AsyncSession, now: datetime, limit: int = 100) -> list[Raid]:
        result = await db_session.execute(
            select(self.model)
            .where(self.model.status == RaidStatus.TRAVELLING, self.model.resolves_at <= now)
            .order_by(col(self.model.resolves_at))
            .limit(limit)
        )
        return list(result.scalars().all())

    async def has_active_for_attacker(self, db_session: AsyncSession, vault_id: UUID) -> bool:
        result = await db_session.execute(
            select(self.model.id)
            .where(self.model.attacker_vault_id == vault_id, self.model.status == RaidStatus.TRAVELLING)
            .limit(1)
        )
        return result.scalar_one_or_none() is not None

    async def has_active_for_vault(self, db_session: AsyncSession, vault_id: UUID) -> bool:
        result = await db_session.execute(
            select(self.model.id)
            .where(
                self.model.status == RaidStatus.TRAVELLING,
                (self.model.attacker_vault_id == vault_id) | (self.model.defender_vault_id == vault_id),
            )
            .limit(1)
        )
        return result.scalar_one_or_none() is not None

    async def get_door_room(self, db_session: AsyncSession, vault_id: UUID) -> Room | None:
        result = await db_session.execute(
            select(Room).where(Room.vault_id == vault_id, func.lower(Room.name) == "vault door")
        )
        return result.scalar_one_or_none()

    async def list_rooms(self, db_session: AsyncSession, vault_id: UUID) -> list[Room]:
        result = await db_session.execute(
            select(Room).where(Room.vault_id == vault_id).order_by(col(Room.coordinate_y), col(Room.coordinate_x))
        )
        return list(result.scalars().all())

    async def lock_dwellers(self, db_session: AsyncSession, dweller_ids: list[UUID]) -> list[Dweller]:
        if not dweller_ids:
            return []
        result = await db_session.execute(
            select(Dweller)
            .where(col(Dweller.id).in_(dweller_ids))
            .order_by(col(Dweller.id))
            .options(selectinload(Dweller.weapon), selectinload(Dweller.outfit))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return list(result.scalars().all())


raid = CRUDRaid(Raid)
