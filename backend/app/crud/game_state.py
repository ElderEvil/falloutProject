"""CRUD operations for GameState model."""

import logging
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import ColumnElement, update
from sqlmodel import and_, col, or_, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.models.game_state import GameState
from app.models.vault import Vault
from app.utils.time import utcnow

logger = logging.getLogger(__name__)


class CRUDGameState:
    """CRUD operations for game state management."""

    @staticmethod
    async def get_by_vault_id(db_session: AsyncSession, vault_id: UUID) -> GameState | None:
        """Get game state by vault ID."""
        query = select(GameState).where(GameState.vault_id == vault_id)
        result = await db_session.execute(query)
        return result.scalars().first()

    @staticmethod
    async def get_or_create(db_session: AsyncSession, vault_id: UUID, *, commit: bool = True) -> GameState:
        """Get or create state, race-safe against concurrent first ticks.

        INSERT ... ON CONFLICT DO NOTHING makes the loser's insert a no-op instead of a
        unique-violation rollback, then the row is re-selected and the winner's state returned
        to both racers.
        """
        game_state = await CRUDGameState.get_by_vault_id(db_session, vault_id)

        if not game_state:
            from sqlalchemy.dialects.postgresql import insert as pg_insert

            stmt = (
                pg_insert(GameState)
                .values(vault_id=vault_id, resource_remainders={})
                .on_conflict_do_nothing(index_elements=["vault_id"])
            )
            await db_session.execute(stmt)
            game_state = await CRUDGameState.get_by_vault_id(db_session, vault_id)
            if commit:
                await db_session.commit()
                await db_session.refresh(game_state)

        return game_state

    @staticmethod
    async def pause(db_session: AsyncSession, vault_id: UUID) -> GameState:
        """Pause game state for a vault."""
        game_state = await CRUDGameState.get_or_create(db_session, vault_id)
        game_state.pause()
        db_session.add(game_state)
        await db_session.commit()
        await db_session.refresh(game_state)
        return game_state

    @staticmethod
    async def pause_many(db_session: AsyncSession, vault_ids: list[UUID]) -> None:
        """Stage pauses without committing; an account operation owns the transaction."""
        for vault_id in vault_ids:
            game_state = await CRUDGameState.get_or_create(db_session, vault_id, commit=False)
            game_state.pause()
            db_session.add(game_state)

    @staticmethod
    async def touch_owner_activity(
        db_session: AsyncSession, vault_id: UUID, user_id: UUID, *, every: timedelta
    ) -> bool:
        """Stamp the owner's activity at most once per ``every``; never waits on a row the tick holds.

        Only the vault's owner counts: a superuser opening someone else's vault is not its player.
        """
        now = utcnow()
        claimable = (
            select(GameState.vault_id)
            .join(Vault, col(Vault.id) == GameState.vault_id)
            .where(
                GameState.vault_id == vault_id,
                Vault.user_id == user_id,
                col(GameState.last_activity_time) < now - every,
            )
            .with_for_update(of=GameState, skip_locked=True)
        )
        result = await db_session.execute(
            update(GameState)
            .where(col(GameState.vault_id).in_(claimable.scalar_subquery()))
            .values(last_activity_time=now)
            .execution_options(synchronize_session=False)
        )
        return bool(result.rowcount)

    @staticmethod
    async def record_presence(db_session: AsyncSession, vault_id: UUID) -> GameState:
        """Stamp a visibility-gated vault-view heartbeat for spawn gating."""
        game_state = await CRUDGameState.get_or_create(db_session, vault_id)
        game_state.last_presence_at = utcnow()
        db_session.add(game_state)
        await db_session.commit()
        await db_session.refresh(game_state)
        return game_state

    @staticmethod
    async def resume(db_session: AsyncSession, vault_id: UUID) -> GameState:
        """Resume game state for a vault."""
        game_state = await CRUDGameState.get_or_create(db_session, vault_id)
        game_state.resume()
        db_session.add(game_state)
        await db_session.commit()
        await db_session.refresh(game_state)
        return game_state

    @staticmethod
    async def update_tick(db_session: AsyncSession, vault_id: UUID, seconds_passed: int) -> GameState:
        """Update game state after a tick."""
        game_state = await CRUDGameState.get_or_create(db_session, vault_id)
        game_state.update_tick(seconds_passed)
        db_session.add(game_state)
        await db_session.commit()
        await db_session.refresh(game_state)
        return game_state

    @staticmethod
    async def get_due(
        db_session: AsyncSession, *, idle_since: datetime, frozen_since: datetime, idle_tick_before: datetime
    ) -> list[GameState]:
        """Active, unpaused states due a tick: the owner was seen after ``idle_since`` (a request or a vault view),
        or after ``frozen_since`` with the last tick before ``idle_tick_before``."""

        def seen_since(moment: datetime) -> ColumnElement[bool]:
            return or_(col(GameState.last_activity_time) >= moment, col(GameState.last_presence_at) >= moment)

        query = select(GameState).where(
            col(GameState.is_active),
            ~col(GameState.is_paused),
            or_(
                seen_since(idle_since),
                and_(seen_since(frozen_since), col(GameState.last_tick_time) <= idle_tick_before),
            ),
        )
        return list((await db_session.execute(query)).scalars().all())

    @staticmethod
    async def get_all_active(db_session: AsyncSession) -> list[GameState]:
        """Get all active (not paused) game states."""
        query = select(GameState).where(GameState.is_active & ~GameState.is_paused)
        result = await db_session.execute(query)
        return list(result.scalars().all())


game_state_crud = CRUDGameState()
