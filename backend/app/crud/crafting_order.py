"""CRUD operations for workshop crafting orders."""

from datetime import datetime, timedelta
from uuid import UUID

from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import CraftingOrderStatus
from app.crud.base import CRUDBase
from app.models.crafting_order import CraftingOrder
from app.schemas.crafting import CraftingOrderCreate, CraftingOrderUpdate
from app.utils.time import shift_deadline_window


class CRUDCraftingOrder(CRUDBase[CraftingOrder, CraftingOrderCreate, CraftingOrderUpdate]):
    """Queries for the workshop queue."""

    async def get_active_by_vault(self, db_session: AsyncSession, vault_id: UUID) -> list[CraftingOrder]:
        """Orders still being worked on, oldest first."""
        result = await db_session.execute(
            select(CraftingOrder)
            .where(CraftingOrder.vault_id == vault_id, CraftingOrder.status == CraftingOrderStatus.ACTIVE)
            .order_by(CraftingOrder.started_at)
        )
        return list(result.scalars().all())

    async def get_active_by_vault_for_update(
        self, db_session: AsyncSession, vault_id: UUID, *, skip_locked: bool = True
    ) -> list[CraftingOrder]:
        """Lock active orders for the tick so a concurrent cancel cannot be overwritten.

        The tick relies on the default ``skip_locked=True`` so it can step over an order a cancel
        already holds; after waiting, PostgreSQL re-checks the ACTIVE predicate, so a committed
        cancellation is never resurrected as completed. The resume sweep passes ``skip_locked=False``
        because it runs once: an order a tick still holds must be waited for, not skipped, or its
        clock would stay unshifted for good.
        """
        result = await db_session.execute(
            select(CraftingOrder)
            .where(CraftingOrder.vault_id == vault_id, CraftingOrder.status == CraftingOrderStatus.ACTIVE)
            .order_by(CraftingOrder.started_at)
            .with_for_update(skip_locked=skip_locked)
            .execution_options(populate_existing=True)
        )
        return list(result.scalars().all())

    async def shift_completion_clocks(
        self, db_session: AsyncSession, vault_id: UUID, paused: timedelta, now: datetime
    ) -> None:
        """Defer active orders by the paused span, so a frozen game clock cannot finish them."""
        for order in await self.get_active_by_vault_for_update(db_session, vault_id, skip_locked=False):
            order.started_at, order.estimated_completion_at = shift_deadline_window(
                order.started_at, order.estimated_completion_at, paused=paused, resumed_at=now
            )
            db_session.add(order)

    async def has_uncollected(self, db_session: AsyncSession, vault_id: UUID, item_type: str, item_name: str) -> bool:
        """True while an order for this exact item is active or awaiting collection."""
        result = await db_session.execute(
            select(CraftingOrder.id)
            .where(
                CraftingOrder.vault_id == vault_id,
                CraftingOrder.item_type == item_type,
                CraftingOrder.item_name == item_name,
                CraftingOrder.status.notin_([CraftingOrderStatus.COLLECTED, CraftingOrderStatus.CANCELLED]),
            )
            .limit(1)
        )
        return result.first() is not None

    async def get_by_vault(self, db_session: AsyncSession, vault_id: UUID) -> list[CraftingOrder]:
        """Every order for a vault, newest first."""
        result = await db_session.execute(
            select(CraftingOrder).where(CraftingOrder.vault_id == vault_id).order_by(CraftingOrder.started_at.desc())
        )
        return list(result.scalars().all())

    async def get_for_vault(self, db_session: AsyncSession, order_id: UUID, vault_id: UUID) -> CraftingOrder | None:
        """One order scoped to its vault, so foreign ids cannot resolve."""
        result = await db_session.execute(
            select(CraftingOrder).where(CraftingOrder.id == order_id, CraftingOrder.vault_id == vault_id)
        )
        return result.scalars().first()

    async def get_for_vault_for_update(
        self, db_session: AsyncSession, order_id: UUID, vault_id: UUID
    ) -> CraftingOrder | None:
        """Lock one order while it is collected, so two requests cannot both grant it."""
        result = await db_session.execute(
            select(CraftingOrder)
            .where(CraftingOrder.id == order_id, CraftingOrder.vault_id == vault_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalars().first()


crafting_order = CRUDCraftingOrder(CraftingOrder)
