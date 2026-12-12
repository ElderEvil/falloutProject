"""Row access for war raids; all rules live in raid_service."""

from datetime import datetime
from uuid import UUID

from sqlmodel import col, func, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import RaidStatus
from app.crud.base import CRUDBase
from app.models.dweller import Dweller
from app.models.raid import Raid


class CRUDRaid(CRUDBase[Raid, None, None]):
    """Raids plus their due/active lookups; room and dweller reads reuse their own CRUD."""

    async def get_for_update(self, db_session: AsyncSession, raid_id: UUID) -> Raid | None:
        result = await db_session.exec(
            select(self.model)
            .where(self.model.id == raid_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.one_or_none()

    async def list_for_vault(
        self, db_session: AsyncSession, vault_id: UUID, *, active_only: bool = False
    ) -> list[Raid]:
        query = select(self.model).where(
            (self.model.attacker_vault_id == vault_id) | (self.model.defender_vault_id == vault_id)
        )
        if active_only:
            query = query.where(self.model.status == RaidStatus.TRAVELLING)
        return list(await db_session.exec(query.order_by(col(self.model.created_at).desc())))

    async def list_due_for_vault(self, db_session: AsyncSession, vault_id: UUID, now: datetime) -> list[Raid]:
        result = await db_session.exec(
            select(self.model).where(
                self.model.status == RaidStatus.TRAVELLING,
                self.model.resolves_at <= now,
                (self.model.attacker_vault_id == vault_id) | (self.model.defender_vault_id == vault_id),
            )
        )
        return list(result.all())

    async def list_due(self, db_session: AsyncSession, now: datetime, limit: int = 100) -> list[Raid]:
        result = await db_session.exec(
            select(self.model)
            .where(self.model.status == RaidStatus.TRAVELLING, self.model.resolves_at <= now)
            .order_by(col(self.model.resolves_at))
            .limit(limit)
        )
        return list(result.all())

    async def active_defenders(self, db_session: AsyncSession, target_id: UUID | None = None) -> set[UUID]:
        """One bulk lookup for the atlas, scoped to the locked target at launch."""
        query = select(self.model.defender_vault_id).where(self.model.status == RaidStatus.TRAVELLING)
        if target_id is not None:
            query = query.where(self.model.defender_vault_id == target_id)
        return set(await db_session.exec(query))

    async def has_active_for_attacker(self, db_session: AsyncSession, vault_id: UUID) -> bool:
        result = await db_session.exec(
            select(self.model.id)
            .where(self.model.attacker_vault_id == vault_id, self.model.status == RaidStatus.TRAVELLING)
            .limit(1)
        )
        return result.one_or_none() is not None

    async def has_active_for_vault(self, db_session: AsyncSession, vault_id: UUID) -> bool:
        result = await db_session.exec(
            select(self.model.id)
            .where(
                self.model.status == RaidStatus.TRAVELLING,
                (self.model.attacker_vault_id == vault_id) | (self.model.defender_vault_id == vault_id),
            )
            .limit(1)
        )
        return result.one_or_none() is not None

    async def last_launched_at(self, db_session: AsyncSession, vault_id: UUID) -> datetime | None:
        """When this vault last sent raiders, settled or not; the cooldown gate reads it."""
        result = await db_session.exec(
            select(self.model.created_at)
            .where(self.model.attacker_vault_id == vault_id)
            .order_by(col(self.model.created_at).desc())
            .limit(1)
        )
        return result.one_or_none()

    async def count_living_dwellers(self, db_session: AsyncSession, vault_id: UUID) -> int:
        """Population the atlas and the launch path both judge a vault by."""
        result = await db_session.exec(
            select(func.count())
            .select_from(Dweller)
            .where(
                Dweller.vault_id == vault_id,
                Dweller.is_deleted == False,  # ruff: ignore[true-false-comparison]
                Dweller.is_dead == False,  # ruff: ignore[true-false-comparison]
            )
        )
        return int(result.one())


raid = CRUDRaid(Raid)
