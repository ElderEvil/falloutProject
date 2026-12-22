from collections.abc import Sequence
from datetime import datetime, timedelta
from typing import cast
from uuid import UUID

from sqlalchemy import CursorResult, and_, func, or_, update
from sqlmodel import col, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import NotificationType
from app.crud.base import CRUDBase
from app.models.notification import Notification, NotificationCreate, NotificationUpdate
from app.utils.time import utcnow


class CRUDNotification(CRUDBase[Notification, NotificationCreate, NotificationUpdate]):
    async def create(
        self, db_session: AsyncSession, obj_in: NotificationCreate, *, commit: bool = True
    ) -> Notification:
        """Create a notification row; commit deferred with the caller when requested.

        WebSocket/SSE delivery runs after the row exists, so deferring the commit also defers
        delivery timing.
        """
        db_obj = self.model.model_validate(obj_in)
        db_session.add(db_obj)
        if commit:
            await db_session.commit()
        else:
            await db_session.flush()
        await db_session.refresh(db_obj)
        return db_obj

    async def get_user_notifications(
        self,
        db: AsyncSession,
        user_id: UUID,
        *,
        unread_only: bool = False,
        vault_id: UUID | None = None,
        is_read: bool | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[Notification]:
        """Get notifications for a user"""
        from sqlalchemy import desc

        query = select(Notification).where(Notification.user_id == user_id).where(~col(Notification.is_dismissed))

        if vault_id is not None:
            query = query.where(Notification.vault_id == vault_id)
        if is_read is not None:
            query = query.where(col(Notification.is_read) == is_read)

        if unread_only:
            query = query.where(~col(Notification.is_read))

        query = (
            query.order_by(desc(col(Notification.created_at)), desc(col(Notification.id))).offset(offset).limit(limit)
        )
        result = await db.execute(query)  # ty: ignore[deprecated] -- Compatible with tick/test SQLAlchemy sessions.
        return list(result.scalars().all())

    async def get_deaths_for_vault(
        self, db: AsyncSession, vault_id: UUID, *, hours: int = 24, limit: int = 3
    ) -> list[Notification]:
        """Recent death notifications for one vault, newest first.

        Deaths are rare enough that the newest-few-notifications feed buries them under level-ups within
        minutes, so the broadcast fetches them separately instead of trusting the general feed.
        """
        cutoff = utcnow() - timedelta(hours=hours)
        query = (
            select(Notification)
            .where(
                Notification.vault_id == vault_id,
                col(Notification.notification_type) == NotificationType.DWELLER_DIED.value,
                col(Notification.created_at) >= cutoff,
            )
            .order_by(col(Notification.created_at).desc(), col(Notification.id).desc())
            .limit(limit)
        )
        result = await db.execute(query)  # ty: ignore[deprecated] -- Compatible with tick/test SQLAlchemy sessions.
        return list(result.scalars().all())

    async def get_recent_for_vault(
        self,
        db: AsyncSession,
        vault_id: UUID,
        *,
        limit: int = 5,
        exclude_types: Sequence[NotificationType] | None = None,
    ) -> list[Notification]:
        """Most recent notifications for one vault, newest first.

        ``exclude_types`` drops rows the caller never shows, *before* the limit applies — otherwise a
        burst of one noisy type (training rounds) pushes the rows it should surface out of the page.
        """
        query = select(Notification).where(Notification.vault_id == vault_id)
        if exclude_types:
            query = query.where(col(Notification.notification_type).notin_(exclude_types))
        query = query.order_by(col(Notification.created_at).desc(), col(Notification.id).desc()).limit(limit)
        result = await db.execute(query)  # ty: ignore[deprecated] -- Compatible with tick/test SQLAlchemy sessions.
        return list(result.scalars().all())

    async def count_by_user(self, db_session: AsyncSession, user_id: UUID) -> int:
        """Count every notification owned by a user, including dismissed ones."""
        result = await db_session.execute(
            select(func.count()).select_from(Notification).where(col(Notification.user_id) == user_id)
        )
        return int(result.scalar_one())

    async def reassign_user(
        self, db_session: AsyncSession, source_user_id: UUID, target_user_id: UUID, *, commit: bool = True
    ) -> int:
        """Move every notification from the source account to the target."""
        result = await db_session.execute(
            update(Notification)
            .where(col(Notification.user_id) == source_user_id)
            .values(user_id=target_user_id)
            .execution_options(synchronize_session=False)
        )
        if commit:
            await db_session.commit()
        else:
            await db_session.flush()
        return cast("CursorResult", result).rowcount or 0

    async def get_unread_count(self, db: AsyncSession, user_id: UUID) -> int:
        """Count visible unread notifications without loading the rows."""
        query = (
            select(func.count())
            .select_from(Notification)
            .where(Notification.user_id == user_id)
            .where(~col(Notification.is_read))
            .where(~col(Notification.is_dismissed))
        )
        result = await db.execute(query)  # ty: ignore[deprecated] -- Compatible with tick/test SQLAlchemy sessions.
        return int(result.scalar_one())

    async def mark_as_read(
        self, db: AsyncSession, notification_id: UUID, user_id: UUID, *, commit: bool = True
    ) -> Notification | None:
        """Mark notification as read."""
        notification = await self.get(db, id=notification_id)
        if notification and notification.user_id == user_id:
            notification.is_read = True
            notification.read_at = utcnow()
            db.add(notification)
            if commit:
                await db.commit()
                await db.refresh(notification)
            else:
                await db.flush()
            return notification
        return None

    async def mark_all_as_read(self, db: AsyncSession, user_id: UUID, *, vault_id: UUID | None = None) -> int:
        """Mark visible unread notifications read, optionally within a single vault."""
        query = (
            update(Notification)
            .where(col(Notification.user_id) == user_id)
            .where(~col(Notification.is_read))
            .where(~col(Notification.is_dismissed))
            .values(is_read=True, read_at=utcnow())
        )
        if vault_id is not None:
            query = query.where(col(Notification.vault_id) == vault_id)
        result = await db.execute(query)  # ty: ignore[deprecated] -- ORM UPDATE requires execute, not exec.
        await db.commit()
        return cast("CursorResult", result).rowcount or 0

    async def get_latest_unread_for_update(
        self, db: AsyncSession, user_id: UUID, vault_id: UUID, notification_type: NotificationType
    ) -> Notification | None:
        """The newest visible unread row of one type in one vault, locked for folding into its successor."""
        result = await db.execute(  # ty: ignore[deprecated] -- Compatible with tick/test SQLAlchemy sessions.
            select(Notification)
            .where(
                Notification.user_id == user_id,
                Notification.vault_id == vault_id,
                Notification.notification_type == notification_type,
                ~col(Notification.is_read),
                ~col(Notification.is_dismissed),
            )
            .order_by(col(Notification.created_at).desc())
            .limit(1)
            .with_for_update()
        )
        return result.scalars().first()

    async def dismiss(
        self, db: AsyncSession, notification_id: UUID, user_id: UUID, *, commit: bool = True
    ) -> Notification | None:
        """Dismiss (soft delete) a notification."""
        notification = await self.get(db, id=notification_id)
        if notification and notification.user_id == user_id:
            notification.is_dismissed = True
            db.add(notification)
            if commit:
                await db.commit()
                await db.refresh(notification)
            else:
                await db.flush()
            return notification
        return None

    async def get_expired_batch(
        self,
        db_session: AsyncSession,
        read_cutoff: datetime,
        unread_cutoff: datetime,
        limit: int,
    ) -> list[Notification]:
        """Oldest notification batch eligible for retention cleanup.

        Read or dismissed rows expire at read_cutoff; still-unread undismissed rows only at the
        later unread_cutoff. Dismissed-but-unread rows follow the read path.
        """
        acted_on = or_(col(Notification.is_read).is_(True), col(Notification.is_dismissed).is_(True))
        untouched = and_(col(Notification.is_read).is_(False), col(Notification.is_dismissed).is_(False))
        query = (
            select(Notification)
            .where(
                or_(
                    and_(acted_on, col(Notification.created_at) <= read_cutoff),
                    and_(untouched, col(Notification.created_at) <= unread_cutoff),
                )
            )
            .order_by(col(Notification.created_at).asc())
            .limit(limit)
        )
        result = await db_session.execute(query)  # ty: ignore[deprecated] -- Compatible with SQLAlchemy sessions.
        return list(result.scalars().all())

    async def latest_for_vault(self, db: AsyncSession, vault_id: UUID, notification_type) -> datetime | None:
        result = await db.execute(  # ty: ignore[deprecated] -- Compatible with SQLAlchemy sessions.
            select(func.max(Notification.created_at)).where(
                Notification.vault_id == vault_id, Notification.notification_type == notification_type
            )
        )
        return result.scalar_one_or_none()


notification = CRUDNotification(Notification)
