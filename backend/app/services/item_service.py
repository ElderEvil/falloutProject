"""Item service: canonical sell flow for weapons, outfits, and junk."""

import contextlib
from collections.abc import Sequence
from uuid import UUID

from sqlalchemy.exc import SQLAlchemyError
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.crud.item_base import CRUDItem, get_item_vault_id, get_items_by_vault
from app.crud.junk import CRUDJunk
from app.models.junk import Junk
from app.models.outfit import Outfit
from app.models.pet import Pet
from app.models.vault import Vault
from app.models.weapon import Weapon
from app.schemas.junk import JunkCreate, JunkUpdate
from app.schemas.outfit import OutfitCreate, OutfitUpdate
from app.schemas.weapon import WeaponCreate, WeaponUpdate
from app.services.vault_service import vault_service
from app.utils.dweller_availability import require_vault_equipment_access
from app.utils.exceptions import ResourceConflictException, ResourceNotFoundException, ensure_found

ItemModel = type[Weapon] | type[Outfit] | type[Junk]
EquippableModel = type[Weapon] | type[Outfit] | type[Pet]

_ITEM_CRUD: dict[ItemModel, CRUDItem | CRUDJunk] = {Weapon: crud.weapon, Outfit: crud.outfit, Junk: crud.junk}
_UNEQUIP_CRUD: dict[EquippableModel, CRUDItem] = {Weapon: crud.weapon, Outfit: crud.outfit, Pet: crud.pet}


def _crud_for(model: ItemModel):
    return _ITEM_CRUD[model]


class ItemService:
    """Item lifecycle operations that span items and vault resources."""

    async def list_junk_for_vault(
        self, db_session: AsyncSession, *, vault_id: UUID, skip: int = 0, limit: int = 100
    ) -> Sequence[Junk]:
        return await crud.junk.get_multi_for_vault(db_session, vault_id, skip=skip, limit=limit)

    async def list_items_for_vault[ItemT: (Weapon, Outfit)](
        self, db_session: AsyncSession, *, model: type[ItemT], vault_id: UUID, skip: int = 0, limit: int = 100
    ) -> Sequence[ItemT]:
        """Items in a vault's storage or equipped by its dwellers."""
        return await get_items_by_vault(db_session, model, vault_id, skip, limit)

    async def get_item[ItemT: (Weapon, Outfit, Junk)](
        self, db_session: AsyncSession, *, model: type[ItemT], item_id: UUID
    ) -> ItemT:
        """Item by id; missing rows raise ResourceNotFoundException."""
        return await _crud_for(model).get(db_session, item_id)

    async def create_item[ItemT: (Weapon, Outfit, Junk)](
        self,
        db_session: AsyncSession,
        *,
        model: type[ItemT],
        item_data: WeaponCreate | OutfitCreate | JunkCreate,
    ) -> ItemT:
        """Admin create; the service owns the commit."""
        item = await _crud_for(model).create(db_session, item_data, commit=False)
        await db_session.commit()
        await db_session.refresh(item)
        return item

    async def update_item[ItemT: (Weapon, Outfit, Junk)](
        self,
        db_session: AsyncSession,
        *,
        model: type[ItemT],
        item_id: UUID,
        item_data: WeaponUpdate | OutfitUpdate | JunkUpdate,
    ) -> ItemT:
        """Admin update; the service owns the commit."""
        item = await _crud_for(model).update(db_session, item_id, item_data, commit=False)
        await db_session.commit()
        return item

    async def delete_item[ItemT: (Weapon, Outfit, Junk)](
        self, db_session: AsyncSession, *, model: type[ItemT], item_id: UUID
    ) -> None:
        """Admin delete; the service owns the commit."""
        await _crud_for(model).delete(db_session, item_id, commit=False)
        await db_session.commit()

    async def equip_item[ItemT: (Weapon, Outfit)](
        self, db_session: AsyncSession, *, item_id: UUID, dweller_id: UUID, model: type[ItemT]
    ) -> ItemT:
        """Equip through the shared CRUD path, then publish the committed action."""
        from app.core.event_bus import GameEvent, event_bus

        dweller = await crud.dweller.get(db_session, dweller_id)
        require_vault_equipment_access(dweller)
        item = await _crud_for(model).get(db_session, item_id)
        item_vault_id = await get_item_vault_id(db_session, item)
        if item_vault_id is not None and item_vault_id != dweller.vault_id:
            raise ResourceNotFoundException(model, item_id)
        item = await _crud_for(model).equip(db_session=db_session, item_id=item_id, dweller_id=dweller_id)
        vault_id = await get_item_vault_id(db_session, item)
        if vault_id:
            await event_bus.emit(
                GameEvent.ITEM_EQUIPPED,
                vault_id,
                {"dweller_id": str(dweller_id), "item_type": model.__name__.lower()},
            )
        return item

    async def unequip_item(self, db_session: AsyncSession, *, item_id: UUID, model: EquippableModel) -> None:
        """Unequip an item in one transaction: the item returns to storage and the slot clears.

        CRUD stages both writes and flushes them; the commit is owned here so a partial unequip
        (item moved, dweller still pointing at it, or the reverse) cannot become visible.
        """
        await _UNEQUIP_CRUD[model].unequip(db_session=db_session, item_id=item_id)
        await db_session.commit()

    async def sell_item(self, db_session: AsyncSession, *, item_id: UUID, model: ItemModel) -> None:
        """Sell an item for caps: credit the owning vault, then delete the item in a single commit."""
        item = await _crud_for(model).get_or_none(db_session, item_id)
        item = ensure_found(item, model, identifier=item_id)
        if getattr(item, "dweller_id", None) is not None:
            raise ResourceConflictException(detail="Cannot sell an equipped item. Unequip it first.")

        vault_id = await get_item_vault_id(db_session, item)
        vault_id = ensure_found(vault_id, Vault, identifier="Unknown - item has no storage or dweller")

        try:
            credited = await self._credit_caps(db_session, vault_id, item.value)
            await db_session.delete(item)
            await db_session.commit()
        except SQLAlchemyError:
            with contextlib.suppress(Exception):
                await db_session.rollback()
            raise

        # Publish only after the sale commits: the objective handler runs on a
        # separate session and must never observe a rolled-back sale.
        from app.core.event_bus import GameEvent, event_bus

        await event_bus.emit(GameEvent.RESOURCE_COLLECTED, vault_id, {"resource_type": "caps", "amount": credited})

    async def scrap_item(self, db_session: AsyncSession, *, item_id: UUID, model: ItemModel) -> list[Junk]:
        """Scrap an item into junk in one transaction, then publish ITEM_SCRAPPED.

        The junk rows and the item's deletion are staged and flushed by CRUD without committing,
        then committed once here; the recipe-progress subscriber runs on its own session, so it
        must never observe a rolled-back scrap.
        """
        item = await _crud_for(model).get_or_none(db_session, item_id)
        item = ensure_found(item, model, identifier=item_id)
        if getattr(item, "dweller_id", None) is not None:
            raise ResourceConflictException(detail="Cannot scrap an equipped item. Unequip it first.")

        vault_id = await get_item_vault_id(db_session, item)
        item_name = item.name
        item_type = "weapon" if model is Weapon else "outfit"
        rarity = str(item.rarity)

        junk_list = await _crud_for(model).scrap(db_session=db_session, item_id=item_id)
        await db_session.commit()

        # Publish only after the scrap commits: the unlock handler runs on a
        # separate session and must never observe a rolled-back scrap.
        if vault_id:
            from app.core.event_bus import GameEvent, event_bus

            await event_bus.emit(
                GameEvent.ITEM_SCRAPPED,
                vault_id,
                {"item_name": item_name, "item_type": item_type, "rarity": rarity},
            )
        return junk_list

    async def _credit_caps(self, db_session: AsyncSession, vault_id: UUID, value: int) -> int:
        """Credit the sale value to the vault via VaultService without committing or emitting.

        Returns the amount actually credited (part of the sell transaction).
        """
        vault = await crud.vault.get_or_none(db_session, vault_id, include_deleted=True)
        vault = ensure_found(vault, Vault, identifier=vault_id)

        return await vault_service.deposit_caps(
            db_session=db_session, vault_obj=vault, amount=value, commit=False, emit_event=False
        )


item_service = ItemService()
