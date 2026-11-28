"""Reads and the ordered pair key for vault relations; CRUD flushes, callers commit."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import and_, or_, update
from sqlalchemy.exc import IntegrityError
from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import VaultRelationStatus
from app.models.vault_relation import VaultRelation


def ordered_pair(first_vault_id: UUID, second_vault_id: UUID) -> tuple[UUID, UUID]:
    """Order a vault pair the way ``vaultrelation`` keys it, so either side reads one row."""
    return (first_vault_id, second_vault_id) if first_vault_id < second_vault_id else (second_vault_id, first_vault_id)


class CRUDVaultRelation:
    async def get_pair(
        self,
        db_session: AsyncSession,
        *,
        vault_id: UUID,
        other_vault_id: UUID,
        for_update: bool = False,
    ) -> VaultRelation | None:
        """The pair's relation row, whichever direction the caller names the two vaults."""
        low, high = ordered_pair(vault_id, other_vault_id)
        query = select(VaultRelation).where(VaultRelation.vault_a_id == low, VaultRelation.vault_b_id == high)
        query = query.with_for_update() if for_update else query
        return (await db_session.execute(query)).scalar_one_or_none()

    async def get_or_create(
        self,
        db_session: AsyncSession,
        *,
        vault_id: UUID,
        other_vault_id: UUID,
        status: VaultRelationStatus = VaultRelationStatus.UNMET,
        for_update: bool = False,
    ) -> VaultRelation:
        """Fetch or insert the pair row; the insert runs in a savepoint so a lost race re-reads the winner."""
        existing = await self.get_pair(
            db_session, vault_id=vault_id, other_vault_id=other_vault_id, for_update=for_update
        )
        if existing is not None:
            return existing
        low, high = ordered_pair(vault_id, other_vault_id)
        relation = VaultRelation(vault_a_id=low, vault_b_id=high, status=status)
        try:
            async with db_session.begin_nested():
                db_session.add(relation)
                await db_session.flush()
        except IntegrityError:
            winner = await self.get_pair(
                db_session, vault_id=vault_id, other_vault_id=other_vault_id, for_update=for_update
            )
            if winner is None:
                raise
            return winner
        return relation

    async def list_for_vault(
        self, db_session: AsyncSession, *, vault_id: UUID, for_update: bool = False
    ) -> Sequence[VaultRelation]:
        """Every relation this vault is part of, newest first."""
        query = (
            select(VaultRelation)
            .where(or_(VaultRelation.vault_a_id == vault_id, VaultRelation.vault_b_id == vault_id))
            .order_by(VaultRelation.created_at.desc())
        )
        if for_update:
            query = query.with_for_update()
        return (await db_session.execute(query)).scalars().all()

    async def list_with(
        self, db_session: AsyncSession, *, vault_id: UUID, other_vault_ids: Sequence[UUID]
    ) -> Sequence[VaultRelation]:
        """This vault's relations to a batch of vaults in one query, so a market page costs one read."""
        if not other_vault_ids:
            return []
        query = select(VaultRelation).where(
            or_(
                and_(
                    VaultRelation.vault_a_id == vault_id,
                    VaultRelation.vault_b_id.in_(other_vault_ids),
                ),
                and_(
                    VaultRelation.vault_b_id == vault_id,
                    VaultRelation.vault_a_id.in_(other_vault_ids),
                ),
            )
        )
        return (await db_session.execute(query)).scalars().all()

    async def lapse_expired_ceasefires(
        self, db_session: AsyncSession, *, vault_id: UUID, now: datetime
    ) -> Sequence[UUID]:
        """Lapse overdue ceasefires to CONTACT; the WHERE re-checks CEASEFIRE so a fresh filing survives."""
        statement = (
            update(VaultRelation)
            .where(
                or_(VaultRelation.vault_a_id == vault_id, VaultRelation.vault_b_id == vault_id),
                VaultRelation.status == VaultRelationStatus.CEASEFIRE.value,
                VaultRelation.ceasefire_until <= now,
            )
            .values(
                status=VaultRelationStatus.CONTACT.value,
                ceasefire_until=None,
                status_since=now,
            )
            .returning(VaultRelation.id)
        )
        return list((await db_session.execute(statement)).scalars().all())


vault_relation = CRUDVaultRelation()
