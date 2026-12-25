import random
from collections.abc import Sequence
from typing import Any, cast
from uuid import UUID

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased
from sqlmodel import SQLModel, col, select
from sqlmodel.ext.asyncio.session import AsyncSession as SQLModelSession

from app.core.enums import AgeGroupEnum, ItemTypeEnum, JunkTypeEnum, RarityEnum
from app.core.game_config import game_config
from app.crud.base import CRUDBase
from app.models import Outfit, Pet, Storage, Vault, Weapon
from app.models.dweller import Dweller
from app.models.junk import Junk
from app.utils.dweller_availability import require_vault_equipment_access
from app.utils.exceptions import (
    ContentNoChangeException,
    InvalidItemAssignmentException,
    ResourceConflictException,
    ResourceNotFoundException,
    ValidationException,
    ensure_found,
)
from app.utils.item_factory import build_junk
from app.utils.time import utcnow


async def get_items_by_vault[ItemT: (Weapon, Outfit, Pet)](
    db_session: AsyncSession,
    model: type[ItemT],
    vault_id: UUID,
    skip: int = 0,
    limit: int | None = 100,
    *,
    unassigned_only: bool = False,
) -> Sequence[ItemT]:
    """Get items belonging to a vault: in its storage OR equipped by its dwellers.

    ``unassigned_only`` keeps just the rows sitting in storage, which is what the
    storage suggestion ranking reads; ``limit=None`` reads the whole list.
    """
    from sqlmodel import or_, select

    from app.models.dweller import Dweller
    from app.models.storage import Storage

    storage_subquery = select(Storage.id).where(Storage.vault_id == vault_id).scalar_subquery()
    dweller_subquery = select(Dweller.id).where(Dweller.vault_id == vault_id).scalar_subquery()

    query = select(model).where(
        or_(
            col(model.storage_id).in_(storage_subquery),
            col(model.dweller_id).in_(dweller_subquery),
        )
    )
    if unassigned_only:
        query = query.where(col(model.dweller_id).is_(None))
    query = query.offset(skip)
    if limit is not None:
        query = query.limit(limit)
    result = await db_session.execute(query)
    return list(result.scalars().all())


async def lock_item[ItemT: Weapon | Outfit | Pet | Junk](
    db_session: AsyncSession, model: type[ItemT], item_id: UUID
) -> ItemT:
    """Recheck the row after waiting, even when access checks populated the identity map."""
    item = await db_session.get(model, item_id, with_for_update=True, populate_existing=True)
    return ensure_found(item, model, identifier=item_id)


async def get_item_vault_id(db_session: AsyncSession, item: Weapon | Outfit | Junk | Pet) -> UUID | None:
    """Resolve the vault owning an item via its storage or equipping dweller, without lazy loads."""
    if item.storage_id:
        result = await db_session.execute(select(Storage.vault_id).where(Storage.id == item.storage_id))
        return result.scalar_one_or_none()
    if dweller_id := getattr(item, "dweller_id", None):
        result = await db_session.execute(select(Dweller.vault_id).where(col(Dweller.id) == dweller_id))
        return result.scalar_one_or_none()
    return None


class CRUDItem[ModelType: Weapon | Outfit | Pet, CreateSchemaType: SQLModel, UpdateSchemaType: SQLModel](
    CRUDBase[ModelType, CreateSchemaType, UpdateSchemaType]
):
    async def count_equipped(self, db_session: AsyncSession, vault_id: UUID, name: str | None = None) -> int:
        from sqlalchemy import func

        dweller_subquery = (
            select(Dweller.id)
            .where(Dweller.vault_id == vault_id, ~col(Dweller.is_dead), ~col(Dweller.is_deleted))
            .scalar_subquery()
        )
        query = select(func.count(col(self.model.id))).where(col(self.model.dweller_id).in_(dweller_subquery))
        if name is not None:
            query = query.where(func.lower(self.model.name) == name.lower())
        return int((await db_session.execute(query)).scalar_one())

    async def count_by_name_in_storage(self, db_session: AsyncSession, storage_id: UUID) -> dict[str, int]:
        """Count items of this type in one storage grouped by lowercased name (one statement)."""
        from sqlalchemy import func

        query = (
            select(func.lower(self.model.name), func.count(col(self.model.id)))
            .where(self.model.storage_id == storage_id)
            .group_by(func.lower(self.model.name))
        )
        return {str(name): int(count) for name, count in (await db_session.execute(query)).all()}

    async def count_equipped_by_name(self, db_session: AsyncSession, vault_id: UUID) -> dict[str, int]:
        """Count items of this type equipped by living vault residents, grouped by lowercased name."""
        from sqlalchemy import func

        living_dweller_ids = (
            select(Dweller.id)
            .where(Dweller.vault_id == vault_id, ~col(Dweller.is_dead), ~col(Dweller.is_deleted))
            .scalar_subquery()
        )
        query = (
            select(func.lower(self.model.name), func.count(col(self.model.id)))
            .where(col(self.model.dweller_id).in_(living_dweller_ids))
            .group_by(func.lower(self.model.name))
        )
        return {str(name): int(count) for name, count in (await db_session.execute(query)).all()}

    async def get_equipped(self, db_session: AsyncSession, dweller_id: UUID) -> ModelType | None:
        """The item of this type currently equipped by the dweller, if any."""
        result = await db_session.execute(select(self.model).where(self.model.dweller_id == dweller_id))
        return result.scalar_one_or_none()

    async def get_unassigned_in_storage_by_name(
        self, db_session: AsyncSession, storage_id: UUID, name: str
    ) -> ModelType | None:
        """An unassigned item of this type in one storage matching the name exactly."""
        query = select(self.model).where(
            self.model.storage_id == storage_id,
            col(self.model.dweller_id).is_(None),
            self.model.name == name,
        )
        return (await db_session.execute(query)).scalars().first()

    async def create_many(
        self, db_session: AsyncSession, objs_in: Sequence[ModelType | dict[str, Any]], *, commit: bool = True
    ) -> Sequence[ModelType]:
        """Persist pre-built items; with ``commit=False`` the caller owns the transaction."""
        db_objs = [self.model.model_validate(o) if isinstance(o, dict) else o for o in objs_in]
        db_session.add_all(db_objs)
        if commit:
            await db_session.commit()
            for db_obj in db_objs:
                await db_session.refresh(db_obj)
        else:
            await db_session.flush()
        return db_objs

    async def create(
        self, db_session: SQLModelSession, obj_in: CreateSchemaType | dict, *, commit: bool = True
    ) -> ModelType:
        obj_in = obj_in if isinstance(obj_in, dict) else obj_in.model_dump()
        if obj_in.get("storage_id") and obj_in.get("dweller_id"):
            raise InvalidItemAssignmentException(self.model)
        return await super().create(db_session, cast("CreateSchemaType", obj_in), commit=commit)

    async def update(
        self,
        db_session: SQLModelSession,
        id: int | UUID,
        obj_in: UpdateSchemaType | dict[str, Any],
        *,
        commit: bool = True,
    ) -> ModelType:
        data = obj_in if isinstance(obj_in, dict) else obj_in.model_dump()
        if data.get("storage_id") and data.get("dweller_id"):
            raise InvalidItemAssignmentException(self.model)
        return await super().update(db_session, id=id, obj_in=obj_in, commit=commit)

    async def equip(
        self,
        *,
        db_session: AsyncSession,
        item_id: UUID,
        dweller_id: UUID,
        held_exploration_id: UUID | None = None,
        commit: bool = True,
    ) -> ModelType:
        item_attr = self.model.__name__.lower()

        # Lock the vault before any wearer or item, as in sell and scrap. Two different
        # incoming items can compete for an empty slot, so lock the wearer even then.
        vault_id = await db_session.scalar(
            select(Vault.id)
            .join(Dweller, col(Dweller.vault_id) == Vault.id)
            .where(col(Dweller.id) == dweller_id, ~col(Vault.is_deleted))
            # NO KEY UPDATE: a departing expedition holds the wearer and then checks this row's foreign key.
            .with_for_update(of=Vault, key_share=True)
        )
        vault_id = ensure_found(vault_id, Dweller, identifier=dweller_id)
        dweller = await db_session.scalar(
            select(Dweller)
            .where(col(Dweller.id) == dweller_id, Dweller.vault_id == vault_id, ~col(Dweller.is_deleted))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        dweller = ensure_found(dweller, Dweller, identifier=dweller_id)

        # Youth cannot use equipment until they mature (issue #1036): block
        # CHILD and TEEN at the shared weapons/outfits/pets seam. Elders are
        # mature adults and keep their gear.
        if dweller.age_group in (AgeGroupEnum.CHILD, AgeGroupEnum.TEEN):
            raise ValidationException(
                detail=f"Only adult dwellers can use equipment; {dweller.first_name} is still a {dweller.age_group.value}."
            )

        item = await lock_item(db_session, self.model, item_id)
        item_vault_id = await get_item_vault_id(db_session, item)
        expedition_id = getattr(item, "exploration_id", None)
        if expedition_id is not None and expedition_id != held_exploration_id:
            raise ResourceConflictException(detail=f"{self.model.__name__} {item_id} is away on an expedition.")
        # Internal grants can equip newly created, unassigned gear out on an expedition.
        if item_vault_id is not None:
            if item_vault_id != dweller.vault_id:
                raise ResourceNotFoundException(self.model, item_id)
            require_vault_equipment_access(dweller)
        if item.dweller_id is not None and item.dweller_id != dweller_id:
            raise ResourceConflictException(
                detail=f"{self.model.__name__} {item_id} is already equipped by another dweller."
            )

        slot = select(self.model).where(self.model.dweller_id == dweller_id).with_for_update()
        current_item = (await db_session.scalars(slot.execution_options(populate_existing=True))).one_or_none()

        if current_item:
            if current_item.id == item_id:
                raise ContentNoChangeException(detail=f"Dweller {dweller_id} already has this {item_attr} equipped.")
            current_item.dweller_id = None
            if held_exploration_id is not None:
                # Mid-expedition upgrade: the displaced item stays with the expedition (held state) instead of
                # returning to storage.
                current_item.storage_id = None
                if hasattr(self.model, "exploration_id"):
                    current_item.exploration_id = held_exploration_id
            else:
                current_item.storage_id = (
                    await db_session.scalars(select(Storage.id).where(Storage.vault_id == vault_id))
                ).one()
                if hasattr(self.model, "exploration_id"):
                    current_item.exploration_id = None
            db_session.add(current_item)

        # Equip the new item via FK updates only. Touching the dweller's weapon/outfit/pet relationship here would
        # orphan-cascade-delete the old item (Dweller.weapon/outfit/pet use cascade_delete=True) instead of returning
        # it to storage.
        item.dweller_id = dweller.id
        item.storage_id = None
        if hasattr(self.model, "exploration_id"):
            item.exploration_id = None

        db_session.add(item)
        if commit:
            await db_session.commit()
            await db_session.refresh(item)
        else:
            await db_session.flush()

        # Equipping is an FK-only write, so the dweller's cached relationship still holds the previous value (None for
        # a first equip). Expire it — without touching the relationship itself, which would cascade-delete the item
        # just equipped — so the next read re-loads from the FK.
        db_session.expire(dweller, [item_attr])
        return item

    async def get_held_for_exploration(self, db_session: AsyncSession, exploration_id: UUID) -> Sequence[ModelType]:
        result = await db_session.execute(select(self.model).where(self.model.exploration_id == exploration_id))
        return list(result.scalars().all())

    async def delete_held_for_exploration(self, db_session: AsyncSession, exploration_id: UUID) -> int:
        """Delete all items of this type held by an exploration; returns the deleted count.

        Does not commit — the caller owns the transaction.
        """
        items = await self.get_held_for_exploration(db_session, exploration_id)
        for item in items:
            await db_session.delete(item)
        return len(items)

    @staticmethod
    async def _fetch_unequip_data(
        db_session: AsyncSession, item_id: UUID
    ) -> tuple[Dweller, UUID, str] | tuple[None, None, None]:
        weapon_alias, outfit_alias, pet_alias = aliased(Weapon), aliased(Outfit), aliased(Pet)

        query = (
            select(
                Dweller,
                col(Storage.id).label("storage_id"),
                col(weapon_alias.id).is_not(None).label("is_weapon"),
                col(pet_alias.id).is_not(None).label("is_pet"),
            )
            .select_from(Dweller)
            .join(Vault, col(Dweller.vault_id) == Vault.id)
            .join(Storage, col(Vault.id) == Storage.vault_id)
            .outerjoin(weapon_alias, (col(Dweller.id) == weapon_alias.dweller_id) & (col(weapon_alias.id) == item_id))
            .outerjoin(outfit_alias, (col(Dweller.id) == outfit_alias.dweller_id) & (col(outfit_alias.id) == item_id))
            .outerjoin(pet_alias, (col(Dweller.id) == pet_alias.dweller_id) & (col(pet_alias.id) == item_id))
            .where(
                (col(weapon_alias.id) == item_id) | (col(outfit_alias.id) == item_id) | (col(pet_alias.id) == item_id)
            )
        )

        result = await db_session.execute(query)
        row = result.first()

        if not row:
            return None, None, None

        dweller, storage_id, is_weapon, is_pet = row
        if is_weapon:
            item_type = ItemTypeEnum.WEAPON
        elif is_pet:
            item_type = ItemTypeEnum.PET
        else:
            item_type = ItemTypeEnum.OUTFIT

        return dweller, storage_id, item_type

    @staticmethod
    def _get_item_model(item_type: str) -> type[Weapon | Outfit | Pet]:
        match item_type:
            case ItemTypeEnum.WEAPON:
                return Weapon
            case ItemTypeEnum.OUTFIT:
                return Outfit
            case ItemTypeEnum.PET:
                return Pet
            case _:
                msg = f"Unsupported item type for equip/unequip: {item_type}"
                raise ValueError(msg)

    @staticmethod
    async def _update_item(
        db_session: AsyncSession, item_model: type[Weapon | Outfit | Pet], item_id: UUID, storage_id: UUID
    ) -> None:
        values: dict[str, Any] = {"dweller_id": None, "storage_id": storage_id}
        if item_model is Weapon:
            values["last_maintenance_trial_at"] = utcnow()
        await db_session.execute(update(item_model).where(col(item_model.id) == item_id).values(**values))

    @staticmethod
    async def _update_dweller(db_session: AsyncSession, dweller: Dweller, item_type: str) -> None:
        setattr(dweller, item_type, None)
        db_session.add(dweller)

    async def unequip(self, *, db_session: AsyncSession, item_id: UUID) -> None:
        """Stage an unequip: the item returns to storage, the dweller's slot is cleared.

        Does not commit — the caller owns the transaction. Both writes are flushed together so
        the item's move and the dweller's slot change become durable or disappear as one unit.
        """
        dweller, storage_id, item_type = await self._fetch_unequip_data(db_session, item_id)

        if dweller is None or storage_id is None or item_type is None:
            raise ResourceNotFoundException(Dweller, item_id)

        item_model = self._get_item_model(item_type)

        await self._update_item(db_session, item_model, item_id, storage_id)
        await self._update_dweller(db_session, dweller, item_type)

        await db_session.flush()

    @staticmethod
    def convert_to_junk(item: Weapon | Outfit) -> list[Junk]:
        """Convert an item into junk by rarity; always creates at least one junk of the item's rarity."""
        legendary_junk, rare_junk, common_junk = (random.choice(list(JunkTypeEnum)) for _ in range(3))

        match item.rarity:
            case RarityEnum.LEGENDARY:
                junk_options = {
                    legendary_junk: (RarityEnum.LEGENDARY, game_config.exploration.same_rarity_junk_probability),
                    rare_junk: (RarityEnum.RARE, game_config.exploration.different_rarity_junk_probability),
                }
            case RarityEnum.RARE:
                junk_options = {
                    rare_junk: (RarityEnum.RARE, game_config.exploration.same_rarity_junk_probability),
                    common_junk: (RarityEnum.COMMON, game_config.exploration.different_rarity_junk_probability),
                }
            case RarityEnum.COMMON:
                junk_options = {
                    common_junk: (RarityEnum.COMMON, game_config.exploration.different_rarity_junk_probability)
                }
            case _:
                error_message = f"Item rarity {item.rarity} is not supported for scrapping."
                raise ValueError(error_message)

        junk_results = []

        same_rarity_junk_type = {
            RarityEnum.LEGENDARY: legendary_junk,
            RarityEnum.RARE: rare_junk,
            RarityEnum.COMMON: common_junk,
        }.get(item.rarity)

        if same_rarity_junk_type:
            junk_results.append(
                build_junk(
                    same_rarity_junk_type.value,
                    item.rarity,
                    value=game_config.exploration.get_junk_value(item.rarity.value),
                    description=f"Derived from {item.name}",
                    junk_type=same_rarity_junk_type,
                )
            )

        for junk_type, (rarity, probability) in junk_options.items():
            if junk_type != same_rarity_junk_type and random.random() < probability:
                junk_results.append(
                    build_junk(
                        junk_type.value,
                        rarity,
                        value=game_config.exploration.get_junk_value(rarity.value),
                        description=f"Derived from {item.name}",
                        junk_type=junk_type,
                    )
                )

        return junk_results

    async def scrap(self, *, db_session: SQLModelSession, item_id: UUID) -> list[Junk]:
        """Stage a scrap: junk rows plus the item's deletion, flushed, without committing.

        The caller owns the transaction: it commits once the staged rows and the deletion are
        durable. Ids come from python-side defaults, so the returned junk rows are safe to read
        before that commit and no refresh statement is needed afterwards.
        """
        item = await db_session.get(self.model, item_id)
        item = ensure_found(item, self.model, identifier=item_id)

        storage_id = item.storage_id

        if isinstance(item, Pet):
            raise ValidationException(detail="Only weapons and outfits can be scrapped.")
        junk_list = self.convert_to_junk(item)

        # Scrapping replaces one item with one or more junk, and selling is the way to free space, so reject a scrap
        # that would push storage past capacity.
        if storage_id:
            from app.crud.storage import storage as storage_crud

            info = await storage_crud.get_info(db_session, storage_id)
            if info["used_space"] - 1 + len(junk_list) > info["max_space"]:
                raise ResourceConflictException("Storage is full")

        for junk in junk_list:
            if storage_id:
                junk.storage_id = storage_id
            db_session.add(junk)

        await db_session.delete(item)
        await db_session.flush()

        return junk_list
