from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import func, insert
from sqlalchemy.exc import IntegrityError
from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.game_config import game_config
from app.models.dweller import Dweller
from app.models.game_state import GameState
from app.models.user import User
from app.models.vault import Vault
from app.models.vault_slot import VaultSlot
from app.utils.exceptions import ResourceConflictException


class CRUDVaultSlot:
    async def claim_next(self, *, db_session: AsyncSession, vault_id: UUID) -> VaultSlot:
        """Claim the lowest free slot for a vault, atomically.

        Candidates come from one snapshot query; each is inserted under a savepoint, the unique
        slot_index constraint rejects losing races, and one commit makes the claim durable.
        Callers must have a transaction open.
        """
        used = set((await db_session.execute(select(VaultSlot.slot_index))).scalars().all())
        for slot_index in range(game_config.vault_slots.count):
            if slot_index in used:
                continue
            slot = VaultSlot(slot_index=slot_index, vault_id=vault_id)
            try:
                async with db_session.begin_nested():
                    db_session.add(slot)
                    await db_session.flush()
            except IntegrityError:
                continue
            await db_session.commit()
            return slot
        raise ResourceConflictException("No vault slots are available.")

    async def claim_for_new_vault(self, *, db_session: AsyncSession, vault_id: UUID) -> int:
        """Claim a slot without committing, for an enclosing vault transaction.

        Insert-only (no pre-read): savepoint per candidate, unique-violation rolls back and
        tries the next index; the caller's commit makes vault + slot durable together.
        """
        for slot_index in range(game_config.vault_slots.count):
            try:
                async with db_session.begin_nested():
                    await db_session.execute(insert(VaultSlot).values(slot_index=slot_index, vault_id=vault_id))
            except IntegrityError:
                continue
            return slot_index
        raise ResourceConflictException("No vault slots are available.")

    async def get_by_vault(self, db_session: AsyncSession, vault_id: UUID) -> VaultSlot | None:
        return (await db_session.execute(select(VaultSlot).where(VaultSlot.vault_id == vault_id))).scalar_one_or_none()

    async def list_markers(self, db_session: AsyncSession) -> Sequence[dict]:
        """One mapping per live, slotted vault: identity, mode, age, population, shield and owner activity.

        The atlas needs these to apply ``raid_block_reason`` without a query per marker.
        """
        living = (
            select(func.count())
            .select_from(Dweller)
            .where(
                Dweller.vault_id == Vault.id,
                Dweller.is_deleted == False,  # ruff: ignore[true-false-comparison]
                Dweller.is_dead == False,  # ruff: ignore[true-false-comparison]
            )
            .correlate(Vault)
            .scalar_subquery()
        )
        result = await db_session.execute(
            select(
                VaultSlot.slot_index,
                VaultSlot.vault_id,
                Vault.number,
                Vault.user_id,
                User.username,
                Vault.scenario_key,
                Vault.incidents_disabled,
                Vault.vault_mode,
                Vault.created_at,
                Vault.shielded_until,
                living.label("dweller_count"),
                GameState.last_activity_time,
                GameState.last_presence_at,
            )
            .select_from(VaultSlot)
            .join(Vault, Vault.id == VaultSlot.vault_id)
            .outerjoin(User, User.id == Vault.user_id)
            .outerjoin(GameState, GameState.vault_id == Vault.id)
            .where(Vault.is_deleted == False)  # ruff: ignore[true-false-comparison]
        )
        return [dict(row) for row in result.mappings().all()]


vault_slot = CRUDVaultSlot()
