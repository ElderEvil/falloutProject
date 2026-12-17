"""Queries for world events and per-vault participation; rules live in world_event_service."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import func
from sqlmodel import col, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import WorldEventStatus
from app.crud.base import CRUDBase
from app.models.world_event import WorldEvent, WorldEventParticipation


class CRUDWorldEvent(CRUDBase[WorldEvent, None, None]):
    """Query access for world events and participations."""

    async def get_active(self, db_session: AsyncSession) -> WorldEvent | None:
        """The ACTIVE event; a partial unique index allows at most one."""
        result = await db_session.execute(select(self.model).where(self.model.status == WorldEventStatus.ACTIVE))
        return result.scalar_one_or_none()

    async def get_covering(self, db_session: AsyncSession, at: datetime) -> WorldEvent | None:
        """The started event whose window contains ``at``: the week a moment belongs to."""
        result = await db_session.execute(
            select(self.model)
            .where(
                self.model.status != WorldEventStatus.SCHEDULED,
                col(self.model.starts_at) <= at,
                col(self.model.ends_at) > at,
            )
            .order_by(col(self.model.starts_at).desc())
            .limit(1)
        )
        return result.scalar_one_or_none()

    async def get_current(self, db_session: AsyncSession) -> WorldEvent | None:
        """The ACTIVE event, else the newest finished one."""
        if event := await self.get_active(db_session):
            return event

        finished = await db_session.execute(
            select(self.model)
            .where(col(self.model.status).in_([WorldEventStatus.COMPLETED, WorldEventStatus.EXPIRED]))
            .order_by(col(self.model.updated_at).desc())
            .limit(1)
        )
        return finished.scalar_one_or_none()

    async def get_for_update(self, db_session: AsyncSession, event_id: UUID) -> WorldEvent | None:
        """FOR UPDATE, or None; populate_existing so a stale identity-map row cannot be returned."""
        result = await db_session.execute(
            select(self.model)
            .where(self.model.id == event_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def get_scheduled(self, db_session: AsyncSession) -> WorldEvent | None:
        """The earliest SCHEDULED event, due or not: next week's teaser."""
        result = await db_session.execute(
            select(self.model)
            .where(self.model.status == WorldEventStatus.SCHEDULED)
            .order_by(col(self.model.starts_at))
            .limit(1)
        )
        return result.scalar_one_or_none()

    async def list_recent_kinds(self, db_session: AsyncSession, limit: int) -> list[str]:
        """Kinds of the newest started events, so the rotation can avoid repeats."""
        result = await db_session.execute(
            select(self.model.kind)
            .where(self.model.status != WorldEventStatus.SCHEDULED)
            .order_by(col(self.model.starts_at).desc())
            .limit(limit)
        )
        return list(result.scalars().all())

    async def list_owing(self, db_session: AsyncSession) -> list[WorldEvent]:
        """COMPLETED events with at least one qualifying participation not yet paid."""
        result = await db_session.execute(
            select(self.model)
            .join(WorldEventParticipation, col(WorldEventParticipation.world_event_id) == col(self.model.id))
            .where(
                self.model.status == WorldEventStatus.COMPLETED,
                col(WorldEventParticipation.reward_claimed_at).is_(None),
                col(WorldEventParticipation.contribution) >= col(self.model.personal_min),
            )
            .distinct()
        )
        return list(result.scalars().all())

    async def list_unpaid_for_update(
        self, db_session: AsyncSession, event: WorldEvent
    ) -> list[WorldEventParticipation]:
        """Qualifying, unpaid participations of one event, locked so a payout runs once."""
        result = await db_session.execute(
            select(WorldEventParticipation)
            .where(
                WorldEventParticipation.world_event_id == event.id,
                col(WorldEventParticipation.reward_claimed_at).is_(None),
                col(WorldEventParticipation.contribution) >= event.personal_min,
            )
            .with_for_update()
        )
        return list(result.scalars().all())

    async def get_participation(
        self, db_session: AsyncSession, event_id: UUID, vault_id: UUID
    ) -> WorldEventParticipation | None:
        """One vault's participation row, or None when it never contributed."""
        result = await db_session.execute(
            select(WorldEventParticipation).where(
                WorldEventParticipation.world_event_id == event_id,
                WorldEventParticipation.vault_id == vault_id,
            )
        )
        return result.scalar_one_or_none()

    async def get_participation_for_update(
        self, db_session: AsyncSession, event_id: UUID, vault_id: UUID
    ) -> WorldEventParticipation | None:
        """One participation row locked FOR UPDATE, or None.

        The unique (event, vault) key makes this lock serialize every contribution for that vault.
        """
        result = await db_session.execute(
            select(WorldEventParticipation)
            .where(
                WorldEventParticipation.world_event_id == event_id,
                WorldEventParticipation.vault_id == vault_id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def participant_count(self, db_session: AsyncSession, event_id: UUID) -> int:
        """Distinct vaults that contributed to one event."""
        result = await db_session.execute(
            select(func.count(func.distinct(col(WorldEventParticipation.vault_id)))).where(
                WorldEventParticipation.world_event_id == event_id
            )
        )
        return int(result.scalar_one())


world_event = CRUDWorldEvent(WorldEvent)
