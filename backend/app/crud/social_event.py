"""CRUD operations for the social event journal (SocialEvent).

Pairs are stored canonically — ``dweller_1_id`` is the lower of the two ids — so the newest-per-pair
read can rely on a single grouping key instead of normalising in SQL.
"""

from datetime import datetime
from uuid import UUID

from sqlmodel import col, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.models.social_event import SocialEvent


def canonical_pair(first: UUID, second: UUID) -> tuple[UUID, UUID]:
    """Order a dweller pair the way ``social_event`` rows are stored."""
    return (first, second) if str(first) < str(second) else (second, first)


class CRUDSocialEvent:
    """CRUD operations for ambient social journal rows."""

    @staticmethod
    async def get(db_session: AsyncSession, event_id: UUID) -> SocialEvent | None:
        """Load one journal row by id; None when it has been swept or never existed."""
        return await db_session.get(SocialEvent, event_id)

    @staticmethod
    async def create(
        db_session: AsyncSession,
        *,
        vault_id: UUID,
        dweller_1_id: UUID,
        dweller_2_id: UUID,
        kind: str | None,
        delta: int,
        affinity_after: int,
        room_id: UUID | None = None,
    ) -> SocialEvent:
        event = SocialEvent(
            vault_id=vault_id,
            dweller_1_id=dweller_1_id,
            dweller_2_id=dweller_2_id,
            kind=kind,
            delta=delta,
            affinity_after=affinity_after,
            room_id=room_id,
        )
        db_session.add(event)
        await db_session.flush()
        return event

    @staticmethod
    async def get_latest_by_vault(db_session: AsyncSession, vault_id: UUID) -> dict[tuple[UUID, UUID], SocialEvent]:
        """The newest event per pair for one vault, keyed by the canonical pair.

        One statement; ``DISTINCT ON`` keeps the first row of each pair after the ordering, which is
        why the ordering has to lead with the pair and then descend on ``created_at``.
        """
        result = await db_session.execute(
            select(SocialEvent)
            .where(SocialEvent.vault_id == vault_id)
            .distinct(SocialEvent.dweller_1_id, SocialEvent.dweller_2_id)
            .order_by(
                SocialEvent.dweller_1_id,
                SocialEvent.dweller_2_id,
                col(SocialEvent.created_at).desc(),
            )
        )
        return {(row.dweller_1_id, row.dweller_2_id): row for row in result.scalars().all()}

    @staticmethod
    async def get_since(db_session: AsyncSession, vault_id: UUID, since: datetime) -> list[SocialEvent]:
        """One vault's rows written since the cutoff, newest first — the voice-line actor's read."""
        result = await db_session.execute(
            select(SocialEvent)
            .where(SocialEvent.vault_id == vault_id, col(SocialEvent.created_at) >= since)
            .order_by(col(SocialEvent.created_at).desc())
        )
        return list(result.scalars().all())

    @staticmethod
    async def has_voiced_since(
        db_session: AsyncSession,
        *,
        vault_id: UUID,
        dweller_1_id: UUID,
        dweller_2_id: UUID,
        kind: str,
        since: datetime,
    ) -> bool:
        """Whether the pair already has a voiced row of the same kind since the cutoff."""
        result = await db_session.execute(
            select(SocialEvent.id)
            .where(
                SocialEvent.vault_id == vault_id,
                SocialEvent.dweller_1_id == dweller_1_id,
                SocialEvent.dweller_2_id == dweller_2_id,
                SocialEvent.kind == kind,
                col(SocialEvent.voice_line).is_not(None),
                col(SocialEvent.created_at) >= since,
            )
            .limit(1)
        )
        return result.first() is not None

    @staticmethod
    async def get_fresh(db_session: AsyncSession, event_id: UUID) -> SocialEvent | None:
        """Re-read one row, overwriting an expired identity-map copy."""
        result = await db_session.execute(
            select(SocialEvent).where(SocialEvent.id == event_id).execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    @staticmethod
    async def get_older_than(db_session: AsyncSession, cutoff: datetime, limit: int) -> list[SocialEvent]:
        """A batch of rows older than the cutoff, oldest first — the cleanup sweep's read."""
        result = await db_session.execute(
            select(SocialEvent)
            .where(col(SocialEvent.created_at) < cutoff)
            .order_by(col(SocialEvent.created_at))
            .limit(limit)
        )
        return list(result.scalars().all())


social_event_crud = CRUDSocialEvent()
