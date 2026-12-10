"""CRUD for the visiting caravan's windows."""

from __future__ import annotations

from typing import TYPE_CHECKING

from sqlmodel import select

from app.models.caravan_visit import CaravanVisit

if TYPE_CHECKING:
    from datetime import datetime
    from uuid import UUID

    from sqlmodel.ext.asyncio.session import AsyncSession


class CRUDCaravanVisit:
    """Reads one vault's window row; writes belong to the visit service's transaction."""

    async def get_by_window(
        self, db_session: AsyncSession, vault_id: UUID, window_start: datetime
    ) -> CaravanVisit | None:
        """The visit frozen for ``window_start``, or None before the first read in that window."""
        result = await db_session.execute(
            select(CaravanVisit).where(CaravanVisit.vault_id == vault_id, CaravanVisit.window_start == window_start)
        )
        return result.scalar_one_or_none()

    async def get_for_update(self, db_session: AsyncSession, visit_id: UUID) -> CaravanVisit | None:
        """One visit row locked FOR UPDATE so a purchase validates and writes the same stock."""
        result = await db_session.execute(
            select(CaravanVisit)
            .where(CaravanVisit.id == visit_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()


caravan_visit_crud = CRUDCaravanVisit()
