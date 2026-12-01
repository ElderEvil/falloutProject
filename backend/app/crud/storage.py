"""Storage CRUD operations for managing vault storage space."""

import logging
from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import or_
from sqlmodel import col, func, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import ItemTypeEnum
from app.crud.base import CRUDBase
from app.models.item import Item
from app.models.junk import Junk
from app.models.outfit import Outfit
from app.models.pet import Pet
from app.models.storage import Storage, StorageBase
from app.models.weapon import Weapon
from app.utils.exceptions import ResourceNotFoundException, ensure_found
from app.utils.storage_policy import NUKA_COLA_LIKE, is_nuka_cola_consumable

logger = logging.getLogger(__name__)


def _storage_counted_items():
    """Rows that occupy storage space: everything except nuka-cola consumables.

    Mirrors app.utils.storage_policy so counting and admission cannot drift on the
    space-free bottle rule.
    """
    return or_(col(Item.item_type) != ItemTypeEnum.CONSUMABLE.value, ~col(Item.name).ilike(NUKA_COLA_LIKE))


class CRUDStorage(CRUDBase[Storage, StorageBase, StorageBase]):
    """CRUD operations for Storage with utility methods."""

    async def count_items(self, db_session: AsyncSession, storage_id: UUID) -> int:
        weapons_result = await db_session.execute(
            select(func.count()).select_from(Weapon).where(Weapon.storage_id == storage_id)
        )
        weapons_count = weapons_result.scalar() or 0

        outfits_result = await db_session.execute(
            select(func.count()).select_from(Outfit).where(Outfit.storage_id == storage_id)
        )
        outfits_count = outfits_result.scalar() or 0

        junk_result = await db_session.execute(
            select(func.count()).select_from(Junk).where(Junk.storage_id == storage_id)
        )
        junk_count = junk_result.scalar() or 0

        items_result = await db_session.execute(
            select(func.count()).select_from(Item).where(Item.storage_id == storage_id, _storage_counted_items())
        )
        items_count = items_result.scalar() or 0

        pets_result = await db_session.execute(
            select(func.count()).select_from(Pet).where(Pet.storage_id == storage_id)
        )
        pets_count = pets_result.scalar() or 0

        total = weapons_count + outfits_count + junk_count + items_count + pets_count

        logger.debug(
            "Counted storage items",
            extra={
                "storage_id": str(storage_id),
                "weapons": weapons_count,
                "outfits": outfits_count,
                "junk": junk_count,
                "items": items_count,
                "pets": pets_count,
                "total": total,
            },
        )

        return total

    async def get_by_vault(self, db_session: AsyncSession, vault_id: UUID) -> Storage | None:
        result = await db_session.execute(select(self.model).where(self.model.vault_id == vault_id))
        return result.scalar_one_or_none()

    async def get_by_vault_for_update(self, db_session: AsyncSession, vault_id: UUID) -> Storage | None:
        """Load fresh vault storage state locked FOR UPDATE."""
        result = await db_session.execute(
            select(self.model)
            .where(self.model.vault_id == vault_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    @staticmethod
    async def create_for_vault(*, db_session: AsyncSession, vault_id: UUID, commit: bool = True) -> Storage:
        storage = Storage(vault_id=vault_id)
        db_session.add(storage)
        if commit:
            await db_session.commit()
        else:
            await db_session.flush()
        return storage

    async def get_max_space(self, db_session: AsyncSession, vault_id: UUID) -> int:
        """Get a vault's storage max space (0 when no storage row exists)."""
        result = await db_session.execute(select(self.model.max_space).where(self.model.vault_id == vault_id))
        return result.scalar_one_or_none() or 0

    async def set_max_space(
        self, db_session: AsyncSession, vault_id: UUID, new_space_max: int, *, commit: bool = True
    ) -> Storage:
        """Set a vault's storage max space; raises ResourceNotFoundException when absent."""
        storage_obj = await self.get_by_vault(db_session, vault_id)
        storage_obj = ensure_found(storage_obj, Storage, identifier=vault_id)
        storage_obj.max_space = new_space_max
        db_session.add(storage_obj)
        if commit:
            await db_session.commit()
            await db_session.refresh(storage_obj)
        else:
            await db_session.flush()
        return storage_obj

    async def adjust_max_space(
        self, db_session: AsyncSession, vault_id: UUID, delta: int, *, commit: bool = True
    ) -> Storage:
        """Shift a vault's storage max space by a room capacity delta."""
        return await self.set_max_space(
            db_session,
            vault_id,
            await self.get_max_space(db_session, vault_id) + delta,
            commit=commit,
        )

    async def set_medical_supplies(
        self, db_session: AsyncSession, vault_id: UUID, stimpack: int, radaway: int, *, commit: bool = True
    ) -> Storage | None:
        """Set stimpack/radaway counts; returns None when no storage row exists."""
        storage_obj = await self.get_by_vault(db_session, vault_id)
        if not storage_obj:
            return None
        storage_obj.stimpack = stimpack
        storage_obj.radaway = radaway
        db_session.add(storage_obj)
        if commit:
            await db_session.commit()
            await db_session.refresh(storage_obj)
        else:
            await db_session.flush()
        return storage_obj

    async def get_available_space(self, db_session: AsyncSession, storage_id: UUID) -> int:
        try:
            storage = await self.get(db_session, id=storage_id)
        except ResourceNotFoundException:
            logger.debug("Storage not found", extra={"storage_id": str(storage_id)})
            return 0

        used = await self.count_items(db_session, storage_id)
        available = max(0, storage.max_space - used)

        logger.debug(
            "Calculated available space",
            extra={
                "storage_id": str(storage_id),
                "max_space": storage.max_space,
                "used": used,
                "available": available,
            },
        )

        return available

    async def update_used_space(self, db_session: AsyncSession, storage_id: UUID) -> Storage:
        try:
            storage = await self.get(db_session, id=storage_id)
        except ResourceNotFoundException as e:
            logger.exception("Storage not found for update")
            raise ValueError(f"Storage not found: {storage_id}") from e

        used = await self.count_items(db_session, storage_id)
        storage.used_space = used
        db_session.add(storage)
        await db_session.flush()

        logger.info(
            "Updated storage used_space",
            extra={
                "storage_id": str(storage_id),
                "used_space": used,
                "max_space": storage.max_space,
            },
        )

        return storage

    async def get_info(self, db_session: AsyncSession, storage_id: UUID) -> dict:
        try:
            storage = await self.get(db_session, id=storage_id)
        except ResourceNotFoundException:
            logger.debug("Storage not found", extra={"storage_id": str(storage_id)})
            return {
                "used_space": 0,
                "max_space": 0,
                "available_space": 0,
                "utilization_pct": 0.0,
            }

        used = await self.count_items(db_session, storage_id)
        max_space = storage.max_space
        available = max(0, max_space - used)
        utilization = (used / max_space * 100) if max_space > 0 else 0.0

        return {
            "used_space": used,
            "max_space": max_space,
            "available_space": available,
            "utilization_pct": round(utilization, 2),
        }

    async def get_all_items(
        self, db_session: AsyncSession, storage_id: UUID
    ) -> dict[str, list[Weapon] | list[Outfit] | list[Junk] | list[Item] | list[Pet]]:
        weapons_result = await db_session.execute(select(Weapon).where(Weapon.storage_id == storage_id))
        outfits_result = await db_session.execute(select(Outfit).where(Outfit.storage_id == storage_id))
        junk_result = await db_session.execute(select(Junk).where(Junk.storage_id == storage_id))
        items_result = await db_session.execute(select(Item).where(Item.storage_id == storage_id))
        pets_result = await db_session.execute(select(Pet).where(Pet.storage_id == storage_id))

        return {
            "weapons": list(weapons_result.scalars().all()),
            "outfits": list(outfits_result.scalars().all()),
            "junk": list(junk_result.scalars().all()),
            "items": list(items_result.scalars().all()),
            "pets": list(pets_result.scalars().all()),
        }

    async def get_unopened_lunchbox(self, db_session: AsyncSession, item_id: UUID, vault_id: UUID) -> Item | None:
        """Fetch one unopened lunchbox Item scoped to a vault."""
        return await self.get_unopened_container(db_session, item_id, vault_id, item_type="lunchbox")

    async def get_unopened_container(
        self, db_session: AsyncSession, item_id: UUID, vault_id: UUID, *, item_type: str
    ) -> Item | None:
        """Fetch one unopened container Item of item_type scoped to a vault.

        Unknown, foreign-vault and other-type rows all return None (indistinguishable 404s).
        The row lock makes concurrent openings single-winner: the loser blocks until the winner
        commits, then sees no row.
        """
        result = await db_session.execute(
            select(Item)
            .join(Storage)
            .where(
                Item.id == item_id,
                Storage.vault_id == vault_id,
                Item.item_type == item_type,
            )
            .with_for_update()
        )
        return result.scalars().first()

    async def get_nuka_cola_for_update(self, db_session: AsyncSession, vault_id: UUID) -> list[Item]:
        """A vault's stored Nuka-Cola items, locked FOR UPDATE in a stable order.

        The space-free policy predicate decides what counts as a bottle, so consuming and
        the storage count can never disagree about a row.
        """
        result = await db_session.execute(
            select(Item)
            .join(Storage)
            .where(Storage.vault_id == vault_id, Item.item_type == ItemTypeEnum.CONSUMABLE.value)
            .order_by(col(Item.name), col(Item.id))
            .with_for_update()
        )
        return [item for item in result.scalars().all() if is_nuka_cola_consumable(item.item_type, item.name)]

    async def delete_items(self, db_session: AsyncSession, items: Sequence[Item]) -> None:
        """Delete Item rows without committing; the caller owns the transaction."""
        for item in items:
            await db_session.delete(item)
        await db_session.flush()


storage = CRUDStorage(Storage)

count_storage_items = storage.count_items
get_storage = storage.get
get_storage_by_vault = storage.get_by_vault
get_storage_by_vault_for_update = storage.get_by_vault_for_update
get_available_space = storage.get_available_space
update_used_space = storage.update_used_space
get_storage_info = storage.get_info
get_all_items = storage.get_all_items
get_unopened_lunchbox = storage.get_unopened_lunchbox
get_unopened_container = storage.get_unopened_container
