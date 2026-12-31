"""CRUD operations for explorations."""

from uuid import UUID

from sqlalchemy import Row, case, func, or_, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import ExplorationStatus
from app.crud.base import CRUDBase
from app.models.exploration import IN_PROGRESS_STATUSES, Exploration
from app.models.team import TeamMember
from app.schemas.exploration import ExplorationCreate, ExplorationUpdate


class CRUDExploration(CRUDBase[Exploration, ExplorationCreate, ExplorationUpdate]):
    """CRUD operations for Exploration model."""

    async def get_by_vault(
        self,
        db_session: AsyncSession,
        *,
        vault_id: UUID,
        active_only: bool = False,
    ) -> list[Exploration]:
        """Get all explorations for a vault; active_only keeps only in-progress runs (exploring or
        on the return leg).
        """
        query = select(Exploration).where(Exploration.vault_id == vault_id)
        if active_only:
            query = query.where(Exploration.status.in_(IN_PROGRESS_STATUSES))
        result = await db_session.execute(query)
        return list(result.scalars().all())

    async def list_trails(self, db_session: AsyncSession, *, vault_id: UUID) -> list[Row]:
        """Where every run of a vault went, without the logs and loot the rest of its row carries.

        A vault keeps all its past runs, so the map reads only these columns; ``events`` is filled for
        legacy runs (no heading) alone, whose path is their discovery events.
        """
        result = await db_session.execute(
            select(
                Exploration.id,
                Exploration.status,
                Exploration.heading_degrees,
                Exploration.trail,
                case((Exploration.heading_degrees.is_(None), Exploration.events)).label("events"),
            ).where(Exploration.vault_id == vault_id)
        )
        return list(result.all())

    async def count_by_vault(self, db_session: AsyncSession, *, vault_id: UUID) -> int:
        """Count every exploration for a vault, past runs included."""
        result = await db_session.execute(
            select(func.count()).select_from(Exploration).where(Exploration.vault_id == vault_id)
        )
        return int(result.scalar_one())

    async def get_for_update(self, db_session: AsyncSession, exploration_id: UUID) -> Exploration | None:
        """One exploration locked FOR UPDATE (reward claiming serialization).

        populate_existing refreshes the instance even when already in the identity map, so a
        tick that loaded the run earlier revalidates against current committed state.
        """
        result = await db_session.execute(
            select(Exploration)
            .where(Exploration.id == exploration_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def get_by_dweller(
        self,
        db_session: AsyncSession,
        *,
        dweller_id: UUID,
    ) -> Exploration | None:
        """Get the in-progress exploration for a dweller (exploring or returning)."""
        result = await db_session.execute(
            select(Exploration)
            .where(Exploration.dweller_id == dweller_id)
            .where(Exploration.status.in_(IN_PROGRESS_STATUSES))
        )
        return result.scalar_one_or_none()

    async def get_in_progress_for_dwellers(
        self,
        db_session: AsyncSession,
        dweller_ids: list[UUID],
    ) -> list[Exploration]:
        """Any open (exploring or returning) run for any of the given dwellers.

        A dispatch party spans the anchor (Exploration.dweller_id) and the TeamMember roster, so
        both are matched — otherwise a non-anchor member reads as free.
        """
        if not dweller_ids:
            return []
        member_team_ids = select(TeamMember.team_id).where(TeamMember.dweller_id.in_(dweller_ids))
        result = await db_session.execute(
            select(Exploration)
            .where(or_(Exploration.dweller_id.in_(dweller_ids), Exploration.team_id.in_(member_team_ids)))
            .where(Exploration.status.in_(IN_PROGRESS_STATUSES))
        )
        return list(result.scalars().all())

    async def has_active_dispatch_to(self, db_session: AsyncSession, *, vault_id: UUID, location_id: UUID) -> bool:
        """True when a party from this vault is still en route to the location."""
        result = await db_session.execute(
            select(Exploration.id)
            .where(
                Exploration.vault_id == vault_id,
                Exploration.target_location_id == location_id,
                Exploration.status == ExplorationStatus.ACTIVE,
            )
            .limit(1)
        )
        return result.first() is not None

    async def has_unfinished_dispatch_to(self, db_session: AsyncSession, *, vault_id: UUID, location_id: UUID) -> bool:
        """True while a party is still out to, or coming back from, the location.

        The partial unique index covers ACTIVE only, so a returning party frees the index slot while still
        occupying the destination — fine for clearing, fatal for a shopping trip's cooldown.
        """
        result = await db_session.execute(
            select(Exploration.id)
            .where(
                Exploration.vault_id == vault_id,
                Exploration.target_location_id == location_id,
                Exploration.status.in_(IN_PROGRESS_STATUSES),
            )
            .limit(1)
        )
        return result.first() is not None

    async def get_active_dispatch_location_ids(
        self,
        db_session: AsyncSession,
        *,
        vault_id: UUID,
        statuses: tuple[ExplorationStatus, ...] = (ExplorationStatus.ACTIVE,),
    ) -> set[UUID]:
        """Map points this vault has a party out to, by the given statuses (ACTIVE by default)."""
        result = await db_session.execute(
            select(Exploration.target_location_id).where(
                Exploration.vault_id == vault_id,
                Exploration.status.in_(statuses),
                Exploration.target_location_id.is_not(None),
            )
        )
        return {target for target in result.scalars() if target is not None}

    async def get_all_active(
        self,
        db_session: AsyncSession,
    ) -> list[Exploration]:
        """Get all in-progress explorations across all vaults."""
        result = await db_session.execute(select(Exploration).where(Exploration.status.in_(IN_PROGRESS_STATUSES)))
        return list(result.scalars().all())

    async def start_return(
        self,
        db_session: AsyncSession,
        *,
        exploration_id: UUID,
        recalled: bool = False,
    ) -> Exploration:
        """Move an exploration onto its return leg; the caller owns the commit."""
        exploration = await self.get(db_session, exploration_id)
        exploration.start_return(recalled=recalled)
        db_session.add(exploration)
        await db_session.flush()
        await db_session.refresh(exploration)
        return exploration

    async def finalize_return(
        self,
        db_session: AsyncSession,
        *,
        exploration_id: UUID,
    ) -> Exploration:
        """Stage an arrived exploration's terminal outcome for the caller's transaction."""
        exploration = await self.get(db_session, exploration_id)
        exploration.finalize_return()
        db_session.add(exploration)
        await db_session.flush()
        return exploration

    async def add_event(
        self,
        db_session: AsyncSession,
        *,
        exploration_id: UUID,
        event_type: str,
        description: str,
        loot: dict | None = None,
    ) -> Exploration:
        """Add an event to an exploration's journey log."""
        exploration = await self.get(db_session, exploration_id)
        exploration.add_event(event_type, description, loot)
        db_session.add(exploration)
        await db_session.commit()
        await db_session.refresh(exploration)
        return exploration

    async def add_loot(
        self,
        db_session: AsyncSession,
        *,
        exploration_id: UUID,
        item_name: str,
        quantity: int = 1,
        rarity: str = "common",
    ) -> Exploration:
        """Add loot to an exploration."""
        exploration = await self.get(db_session, exploration_id)
        exploration.add_loot(item_name, quantity, rarity)
        db_session.add(exploration)
        await db_session.commit()
        await db_session.refresh(exploration)
        return exploration

    async def update_stats(
        self,
        db_session: AsyncSession,
        *,
        exploration_id: UUID,
        distance: int | None = None,
        caps: int | None = None,
        enemies: int | None = None,
    ) -> Exploration:
        """Update exploration statistics."""
        exploration = await self.get(db_session, exploration_id)
        if distance is not None:
            exploration.total_distance += distance
        if caps is not None:
            exploration.total_caps_found += caps
        if enemies is not None:
            exploration.enemies_encountered += enemies

        db_session.add(exploration)
        await db_session.commit()
        await db_session.refresh(exploration)
        return exploration


exploration = CRUDExploration(Exploration)
