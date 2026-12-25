from collections.abc import Sequence
from datetime import datetime
from logging import getLogger
from typing import cast
from uuid import UUID

from sqlalchemy import CursorResult, Row, and_, func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import aliased
from sqlmodel import col, select, update
from sqlmodel.ext.asyncio.session import AsyncSession

from app.crud.base import CRUDBase
from app.models import Dweller, Room, Storage
from app.models.game_state import GameState
from app.models.vault import Vault
from app.schemas.vault import VaultCreate, VaultCreateWithUserID, VaultNumber, VaultUpdate
from app.utils.exceptions import (
    ResourceAlreadyExistsException,
    ValidationException,
    ensure_found,
)
from app.utils.place_seed import get_seeded_vault_numbers

logger = getLogger(__name__)


def _validate_vault_number(number: int) -> None:
    """Reject numbers claimed by seeded NPC vault signals.

    A player vault reusing a seeded number would adopt the NPC marker row (wrong
    coordinates, signal description) instead of its own (50, 50) home.
    """
    if number in get_seeded_vault_numbers():
        raise ValidationException(
            f"Vault number {number} is reserved by a wasteland signal on the atlas. Choose another number."
        )


class CRUDVault(CRUDBase[Vault, VaultCreate, VaultUpdate]):
    async def get_by_user_id(
        self, *, db_session: AsyncSession, user_id: UUID, include_deleted: bool = False
    ) -> Sequence[Vault]:
        query = select(self.model).where(self.model.user_id == user_id)
        if not include_deleted:
            query = query.where(~self.model.is_deleted)
        response = await db_session.execute(query)
        return response.scalars().all()

    async def count_by_user(self, db_session: AsyncSession, user_id: UUID, *, include_deleted: bool = True) -> int:
        """Count a user's vaults; merges must include soft-deleted vaults."""
        query = select(func.count()).select_from(self.model).where(self.model.user_id == user_id)
        if not include_deleted:
            query = query.where(~col(self.model.is_deleted))
        return int((await db_session.execute(query)).scalar_one())

    async def list_numbers_by_user(
        self, db_session: AsyncSession, user_id: UUID, *, include_deleted: bool = True
    ) -> list[int]:
        """Vault numbers for the merge dry-run preview, cheapest first."""
        query = select(self.model.number).where(self.model.user_id == user_id).order_by(self.model.number)
        if not include_deleted:
            query = query.where(~col(self.model.is_deleted))
        return list((await db_session.execute(query)).scalars().all())

    async def reassign_user(
        self, db_session: AsyncSession, source_user_id: UUID, target_user_id: UUID, *, commit: bool = True
    ) -> int:
        result = await db_session.execute(
            update(self.model)
            .where(self.model.user_id == source_user_id)
            .values(user_id=target_user_id)
            .execution_options(synchronize_session=False)
        )
        if commit:
            await db_session.commit()
        else:
            await db_session.flush()
        return cast("CursorResult", result).rowcount or 0

    async def get_non_deleted_ids(self, db_session: AsyncSession) -> list[UUID]:
        return list((await db_session.execute(select(self.model.id).where(self.model.deleted_at.is_(None)))).scalars())

    async def lock_for_update(self, db_session: AsyncSession, vault_id: UUID) -> Vault:
        """Lock an active vault row and return its current committed state.

        Spending services (crafting) serialize here so two concurrent requests cannot both
        validate the same caps and materials.
        """
        vault = await self.get_for_update(db_session, vault_id)
        return ensure_found(vault if vault and not vault.is_deleted else None, self.model, identifier=vault_id)

    async def lock_for_no_key_update(self, db_session: AsyncSession, vault_id: UUID) -> Vault:
        """Lock a vault row FOR NO KEY UPDATE and return its current committed state.

        Use when the transaction goes on to write rows that carry a foreign key to the vault (a
        notification, a junk item). ``FOR UPDATE`` also blocks those inserts' ``FOR KEY SHARE``
        check, which deadlocks against any path that holds a storage lock and then inserts: take
        this mode instead, it still excludes ``lock_for_update`` callers.
        """
        result = await db_session.execute(
            select(self.model)
            .where(self.model.id == vault_id)
            .with_for_update(key_share=False)
            .execution_options(populate_existing=True)
        )
        return result.scalars().one()

    async def get_for_update(self, db_session: AsyncSession, vault_id: UUID) -> Vault | None:
        """One vault row locked FOR UPDATE, or None when missing.

        Expedition site entry, terminal transitions and finale payout serialize on this row so
        a cooldown check and run insert cannot interleave with a run finishing.
        populate_existing refreshes past the identity map.
        """
        result = await db_session.execute(
            select(self.model)
            .where(self.model.id == vault_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    @staticmethod
    async def get_population(*, db_session: AsyncSession, vault_id: UUID) -> int:
        """Current living population (dead and soft-deleted excluded).

        The one definition shared by objectives, requirements and vault display. Capacity checks
        use get_occupied_beds instead.
        """
        from app.crud.dweller import dweller as dweller_crud

        return await dweller_crud.count_living_in_vault(db_session, vault_id)

    @staticmethod
    async def get_occupied_beds(*, db_session: AsyncSession, vault_id: UUID) -> int:
        """Beds in use: the living, plus the dead who can still be revived.

        A revivable dweller keeps their bed, so nobody takes it before they come back.
        """
        from app.crud.dweller import dweller as dweller_crud

        living = await dweller_crud.count_living_in_vault(db_session, vault_id)
        return living + await dweller_crud.count_awaiting_revival(db_session, vault_id)

    @staticmethod
    def population_limit_reached(population_max: int | None, population: int) -> bool:
        """True when a vault at population_max cannot take another dweller; None is an unbounded
        (legacy) cap, 0 means no living space at all.
        """
        return population_max is not None and population >= population_max

    @staticmethod
    def available_population_slots(population_max: int | None, population: int, *, reserved: int = 0) -> int | None:
        """Free dweller slots, or None when unbounded (legacy data).

        reserved holds slots claimed by in-flight arrivals (e.g. active pregnancies) so callers
        cannot over-book the same slot twice.
        """
        if population_max is None:
            return None
        return max(0, population_max - population - reserved)

    async def lock_population_for_update(self, db_session: AsyncSession, vault_id: UUID) -> tuple[Vault, int]:
        """Lock the vault row and return (vault, occupied beds).

        One atomic read for every capacity-sensitive mutation — recruitment, reward grants,
        breeding, transfers — against the same get_occupied_beds definition.
        """
        vault = await self.lock_for_update(db_session, vault_id)
        population = await self.get_occupied_beds(db_session=db_session, vault_id=vault_id)
        return vault, population

    @staticmethod
    async def get_active_ordered(db_session: AsyncSession, limit: int | None = None) -> Sequence[Vault]:
        """Non-deleted vaults ordered by creation date, optionally capped."""
        query = select(Vault).where(~Vault.is_deleted).order_by(Vault.created_at)
        if limit is not None:
            query = query.limit(limit)
        return (await db_session.execute(query)).scalars().all()

    @staticmethod
    async def get_ids_with_live_player(db_session: AsyncSession, active_since: datetime) -> list[UUID]:
        """Non-deleted vault ids, oldest first, whose player is active and not paused (or that have no state yet)."""
        query = (
            select(Vault.id)
            .outerjoin(GameState, col(GameState.vault_id) == Vault.id)
            .where(
                ~col(Vault.is_deleted),
                or_(
                    col(GameState.id).is_(None),
                    and_(~col(GameState.is_paused), col(GameState.last_activity_time) >= active_since),
                ),
            )
            .order_by(Vault.created_at)
        )
        return list((await db_session.execute(query)).scalars().all())

    async def get_population_space(self, *, db_session: AsyncSession, vault_id: UUID) -> tuple[int | None, int]:
        """Population cap with occupied beds; (None, 0) when the vault is missing.

        Counts every dweller, assigned or not — an unassigned dweller still occupies a
        bunk (assigned-only counting let vaults overflow).
        """
        population = await self.get_occupied_beds(db_session=db_session, vault_id=vault_id)
        vault_check = await db_session.execute(select(Vault.population_max).where(Vault.id == vault_id))
        return (vault_check.scalar_one_or_none(), population)

    def _vault_count_select(self):
        """Aggregate select shared by the per-user and per-vault count rows."""

        def _scalar_per_vault(column):
            # One GameState row per vault; a scalar subquery keeps it out of the
            # GROUP BY and cannot multiply the room/dweller aggregates.
            return select(column).where(GameState.vault_id == self.model.id).limit(1).scalar_subquery()

        # Aliased, so the living-only Dweller join below is not what this correlates against.
        fallen = aliased(Dweller)
        awaiting_revival = (
            select(func.count(fallen.id))
            .where(fallen.vault_id == self.model.id, ~fallen.is_deleted, fallen.is_dead, ~fallen.is_permanently_dead)
            .correlate(self.model)
            .scalar_subquery()
        )

        return (
            select(
                self.model,
                func.count(Room.id.distinct()).label("room_count"),
                func.count(Dweller.id.distinct()).label("dweller_count"),
                func.coalesce(func.max(Storage.stimpack), 0).label("stimpack"),
                func.coalesce(func.max(Storage.radaway), 0).label("radaway"),
                _scalar_per_vault(GameState.is_paused).label("is_paused"),
                _scalar_per_vault(GameState.paused_at).label("paused_at"),
                awaiting_revival.label("awaiting_revival_count"),
            )
            .select_from(Vault)
            .join(Room, Room.vault_id == self.model.id, isouter=True)
            .join(
                Dweller,
                and_(Dweller.vault_id == self.model.id, ~Dweller.is_deleted, ~Dweller.is_dead),
                isouter=True,
            )
            .join(Storage, Storage.vault_id == self.model.id, isouter=True)
        )

    async def get_vault_count_rows(self, *, db_session: AsyncSession, user_id: UUID) -> Sequence[Row]:
        """Raw aggregate rows (vault, room_count, dweller_count, stimpack, radaway) for a user's vaults."""
        result = await db_session.execute(
            self._vault_count_select()
            .where(Vault.user_id == user_id)
            .where(Vault.deleted_at.is_(None))
            .group_by(Vault.id)
        )
        return result.all()

    async def get_vault_count_row(self, *, db_session: AsyncSession, vault_id: UUID) -> Row:
        """Raw aggregate row (vault, room_count, dweller_count, stimpack, radaway) for a single vault."""
        result = await db_session.execute(self._vault_count_select().where(Vault.id == vault_id).group_by(Vault.id))
        return result.one()

    @staticmethod
    async def create_storage(*, db_session: AsyncSession, vault_id: UUID, commit: bool = True) -> Storage:
        from app.crud.storage import storage as storage_crud

        return await storage_crud.create_for_vault(db_session=db_session, vault_id=vault_id, commit=commit)

    async def create(self, db_session: AsyncSession, obj_in: VaultCreate) -> Vault:
        _validate_vault_number(obj_in.number if not isinstance(obj_in, dict) else obj_in["number"])
        return await super().create(db_session, obj_in)

    async def create_with_user_id(
        self,
        *,
        db_session: AsyncSession,
        obj_in: VaultCreate | VaultNumber | dict,
        user_id: UUID,
        scenario_key: str | None = None,
    ) -> Vault:
        """Stage a vault row and claim its atlas slot; the caller owns the transaction.

        One caller commit makes both durable or neither; a conflict propagates without
        rolling back the caller's staged work.
        """
        from app.crud.vault_slot import vault_slot as vault_slot_crud

        obj_data = obj_in.model_dump() if hasattr(obj_in, "model_dump") else obj_in
        obj_data["user_id"] = user_id
        obj_in = VaultCreateWithUserID(**obj_data)
        _validate_vault_number(obj_in.number)

        vault = Vault.model_validate(obj_in, update={"scenario_key": scenario_key})
        try:
            db_session.add(vault)
            await db_session.flush()
            await vault_slot_crud.claim_for_new_vault(db_session=db_session, vault_id=vault.id)
        except IntegrityError as e:
            raise ResourceAlreadyExistsException(self.model, vault.number) from e
        await db_session.flush()
        await db_session.refresh(vault)
        return vault

    async def delete(self, db_session: AsyncSession, id: UUID, soft: bool = True) -> Vault:
        """Delete vault and its gamestate.

        Soft delete releases the map slot in the same transaction so deleted vaults cannot
        exhaust slot capacity; hard delete relies on the slot's CASCADE.
        """
        result = await db_session.execute(select(GameState).where(GameState.vault_id == id))
        gamestate = result.scalar_one_or_none()
        if gamestate:
            await db_session.delete(gamestate)

        if not soft:
            await db_session.commit()
            return await super().delete(db_session, id, soft=False)

        from app.crud.vault_slot import vault_slot as vault_slot_crud

        response = await db_session.execute(select(Vault).where(Vault.id == id))
        obj = response.scalar_one_or_none()
        obj = ensure_found(obj, self.model, identifier=id)

        if hasattr(obj, "soft_delete"):
            obj.soft_delete()
            db_session.add(obj)
        slot = await vault_slot_crud.get_by_vault(db_session, id)
        if slot is not None:
            await db_session.delete(slot)
        await db_session.commit()
        await db_session.refresh(obj)
        return obj

    async def restore(self, db_session: AsyncSession, id: UUID) -> Vault:
        """Restore a soft-deleted vault, claiming a fresh map slot first.

        The claim commits with clearing is_deleted, so a full atlas fails the restore instead
        of partially reviving the vault.
        """
        from app.crud.vault_slot import vault_slot as vault_slot_crud

        obj = await self.get(db_session=db_session, id=id, include_deleted=True)

        if not hasattr(obj, "restore"):
            raise AttributeError(f"{self.model.__name__} does not support soft delete")

        if obj.is_deleted:
            await vault_slot_crud.claim_for_new_vault(db_session=db_session, vault_id=obj.id)
        obj.restore()
        db_session.add(obj)
        await db_session.commit()
        await db_session.refresh(obj)
        return obj

    async def list_incident_controls(self, db_session: AsyncSession, *, skip: int, limit: int) -> list[Vault]:
        result = await db_session.execute(
            select(Vault).where(~col(Vault.is_deleted)).order_by(Vault.number, Vault.id).offset(skip).limit(limit)
        )
        return list(result.scalars().all())

    async def set_incidents_disabled(
        self, db_session: AsyncSession, *, disabled: bool, vault_ids: list[UUID] | None
    ) -> int:
        statement = update(Vault).where(~col(Vault.is_deleted)).values(incidents_disabled=disabled)
        if vault_ids is not None:
            statement = statement.where(col(Vault.id).in_(vault_ids))
        result = await db_session.execute(statement)
        return cast("CursorResult", result).rowcount or 0


vault = CRUDVault(Vault)
