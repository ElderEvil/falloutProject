"""CRUD operations for workshop crafting orders."""

from datetime import datetime, timedelta
from uuid import UUID

from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import CraftingOrderStatus
from app.crud.base import CRUDBase
from app.models.crafting_order import CraftingOrder
from app.schemas.crafting import CraftingOrderCreate, CraftingOrderUpdate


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
        """Defer active orders by the paused span, so a frozen game clock cannot finish them.

        Each bench moves as a whole: a queue runs in sequence, so clipping every order against its
        own start would squeeze a waiting order onto the one in front (its shift is truncated at the
        resume time). Orders that began inside the pause start at the resume time instead, keeping
        zero elapsed, and a waiting order is never placed before the one ahead of it finishes: it is
        pushed to that finish, keeping its own duration. Gaps a pause partially consumed are lost —
        only the order is preserved, not its original spacing.
        """
        paused_from = now - paused
        orders = await self.get_active_by_vault_for_update(db_session, vault_id, skip_locked=False)
        for item_type in {order.item_type for order in orders}:
            bench = sorted((o for o in orders if o.item_type == item_type), key=lambda o: o.started_at)
            cursor: datetime | None = None
            for order in bench:
                duration = order.estimated_completion_at - order.started_at
                starts_at = order.started_at + paused if order.started_at <= paused_from else now
                if cursor is not None and starts_at < cursor:
                    starts_at = cursor
                order.started_at = starts_at
                order.estimated_completion_at = starts_at + duration
                cursor = order.estimated_completion_at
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
