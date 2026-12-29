"""Workshop crafting — recipe listing and the timed order queue.

Recipes are catalog items flagged craftable; each recipe tier accepts junk of that tier's rarity or better,
spent cheapest-rarity first, consumed at order start; the item can be collected as soon as the
order reaches its deadline. Theme orders grant permanent vault ownership (crafted_at on vault_theme) instead of a storage item.
"""

import logging
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import SPECIAL_STATS, CraftingOrderStatus, JunkTypeEnum, RarityEnum, RoomTypeEnum
from app.core.event_bus import GameEvent, event_bus
from app.core.game_config import game_config
from app.models.crafting_order import CraftingOrder
from app.models.junk import Junk
from app.models.room import Room
from app.models.storage import Storage
from app.schemas.crafting import CraftingRecipeRead, CraftResultRead
from app.services import catalog_service as data_loader
from app.services.recipe_unlock_service import is_gated, recipe_unlock_service, unlock_hint
from app.services.vault_service import vault_service
from app.utils.exceptions import (
    InsufficientResourcesException,
    ResourceConflictException,
    ValidationException,
    ensure_found,
)
from app.utils.item_factory import build_junk, build_outfit, build_weapon
from app.utils.static_data import game_data_store
from app.utils.time import utcnow

logger = logging.getLogger(__name__)

CRAFTABLE_ITEM_TYPES = ("weapon", "outfit", "theme")

_WORKSHOP_CATEGORIES = {
    "weapon": RoomTypeEnum.CRAFTING,
    "outfit": RoomTypeEnum.CRAFTING,
    "theme": RoomTypeEnum.THEME,
}

_RARITY_ORDER: dict[RarityEnum, int] = {
    RarityEnum.COMMON: 0,
    RarityEnum.RARE: 1,
    RarityEnum.LEGENDARY: 2,
}


class CraftingService:
    """Crafts catalog weapons and outfits from stored junk at a matching workshop."""

    @staticmethod
    def workshop_name(item_type: str) -> str:
        """Catalog room name that crafts this item type (e.g. ``Weapon workshop``)."""
        category = _WORKSHOP_CATEGORIES.get(item_type)
        if category is None:
            raise ValidationException(f"Unknown craftable item type: {item_type}")
        for room in game_data_store.rooms:
            if room.category == category and item_type in room.name.lower():
                return room.name
        raise ValidationException(f"No workshop room is configured for {item_type}s")

    @staticmethod
    def _catalog(item_type: str) -> list[dict[str, Any]]:
        """Catalog entries for one workshop type; the loader behind it is cached."""
        if item_type == "theme":
            return data_loader.load_themes()
        loader = data_loader.load_weapons if item_type == "weapon" else data_loader.load_outfits
        return loader()

    @staticmethod
    def _theme_style(entry: dict[str, Any]) -> str:
        """The room-style key a theme catalog entry owns."""
        return str(entry.get("style") or "")

    @staticmethod
    def _junk_snapshot(spent: list[Junk]) -> list[dict[str, Any]]:
        """The exact junk rows an order consumed, so cancellation can restore them."""
        return [
            {
                "name": item.name,
                "junk_type": item.junk_type.value,
                "rarity": item.rarity.value,
                "value": item.value,
                "description": item.description,
                "image_url": item.image_url,
            }
            for item in spent
        ]

    @staticmethod
    def _legacy_junk_refund(order: CraftingOrder) -> list[dict[str, Any]]:
        """Rebuild an equivalent refund for orders queued before junk snapshots existed."""
        if order.junk_snapshot or order.junk_spent <= 0:
            return []
        entry = order.item_snapshot or {}
        craft_types = {str(junk_type).lower() for junk_type in ((entry.get("craft") or {}).get("types") or [])}
        recipe = game_config.crafting.junk_recipe(order.rarity.value)
        catalog = data_loader.load_junk_items()
        refund: list[dict[str, Any]] = []
        for material, needed in recipe.items():
            matches = [
                item
                for item in catalog
                if str(item.get("rarity", "")).lower() == material
                and (not craft_types or str(item.get("junk_type", "")).lower() in craft_types)
            ]
            matches = matches or [item for item in catalog if str(item.get("rarity", "")).lower() == material]
            for index in range(needed):
                if not matches:
                    break
                item = matches[index % len(matches)]
                refund.append(
                    {
                        "name": str(item["name"]),
                        "junk_type": str(item.get("junk_type", "Valuables")).lower(),
                        "rarity": str(item.get("rarity", material)).lower(),
                        "value": item.get("value"),
                        "description": str(item.get("description") or "Recovered from a cancelled order"),
                        "image_url": item.get("image_url"),
                    }
                )
        return refund[: order.junk_spent]

    @staticmethod
    def craft_types(entry: dict[str, Any]) -> list[str]:
        """Junk types this item accepts, from its catalog craft block."""
        craft = entry.get("craft") or {}
        types = craft.get("types") or []
        return [str(junk_type).lower() for junk_type in types]

    @staticmethod
    def _usable_junk(junk: list[Junk], types: list[str]) -> dict[str, list[Junk]]:
        """The junk a recipe accepts, grouped by the junk's own rarity.

        Only the item's listed junk types count, so scrap of the wrong kind cannot
        pay for the order. The rarity groups are a stock view; ``_spend_plan`` may
        spend a higher rarity on a lower tier.
        """
        allowed = {junk_type.lower() for junk_type in types}
        pools: dict[str, list[Junk]] = {}
        for item in junk:
            if allowed and JunkTypeEnum(item.junk_type).value not in allowed:
                continue
            pools.setdefault(RarityEnum(item.rarity).value, []).append(item)
        return pools

    @classmethod
    def _spend_plan(cls, junk: list[Junk], rarity: RarityEnum, types: list[str]) -> tuple[list[Junk], dict[str, int]]:
        """Pick the materials this recipe needs, plus any per-material shortfall.

        A material tier may be paid by junk of that rarity or better. Tiers are filled
        in ascending rarity so cheap stock absorbs the cheap requirements first, and
        candidates for one tier are ordered by (rarity, value, name) so exactly
        matching junk is spent before better stock.
        """
        recipe = game_config.crafting.junk_recipe(rarity.value)
        tiers = sorted(recipe.items(), key=lambda tier: _RARITY_ORDER[RarityEnum(tier[0])])
        pools = cls._usable_junk(junk, types)
        remaining = sorted(
            (item for pool in pools.values() for item in pool),
            key=lambda item: (_RARITY_ORDER[RarityEnum(item.rarity)], item.value or 0, item.name),
        )

        plan: list[Junk] = []
        shortfall: dict[str, int] = {}
        for material, needed in tiers:
            floor = _RARITY_ORDER[RarityEnum(material)]
            chosen = [item for item in remaining if _RARITY_ORDER[RarityEnum(item.rarity)] >= floor][:needed]
            plan.extend(chosen)
            if len(chosen) < needed:
                shortfall[material] = needed - len(chosen)
            spent_ids = {id(item) for item in chosen}
            remaining = [item for item in remaining if id(item) not in spent_ids]
        return plan, shortfall

    @staticmethod
    def _cost(rarity: RarityEnum) -> tuple[int, int]:
        return game_config.crafting.junk_cost(rarity.value), game_config.crafting.caps_cost(rarity.value)

    async def _find_craftable(self, item_type: str, item_name: str) -> dict[str, Any]:
        catalog = self._catalog(item_type)
        entry = next((item for item in catalog if str(item.get("name", "")).lower() == item_name.lower()), None)
        if entry is None:
            raise ValidationException(f"Unknown {item_type}: {item_name}")
        if not entry.get("craftable", False):
            raise ValidationException(f"{entry['name']} cannot be crafted")
        return entry

    async def list_recipes(self, db_session: AsyncSession, vault_id: UUID, item_type: str) -> list[CraftingRecipeRead]:
        """Craftable entries for one item type, with costs and current affordability."""
        if item_type not in CRAFTABLE_ITEM_TYPES:
            raise ValidationException(f"Unknown craftable item type: {item_type}")

        vault = await crud.vault.get(db_session, vault_id)
        storage = await crud.storage.get_storage_by_vault(db_session, vault_id)
        junk: list[Junk] = await crud.junk.get_in_storage(db_session, storage.id) if storage else []

        # The recipe view reports what the crew would achieve, so the panel never has to infer timing or stock from
        # other endpoints.
        workshop = self.workshop_name(item_type)
        room = await self._workshop_room(db_session, vault_id, workshop)
        workshop_hint = None if room else self._workshop_hint(workshop, item_type)
        crew = await crud.dweller.get_by_room(db_session, room.id) if room else []

        if item_type == "theme":
            crafted_styles = await crud.vault_theme.crafted_styles(db_session, vault_id)
            unlocked_names: set[str] = set()
        else:
            crafted_styles = set()
            unlocked_names = await crud.vault_recipe_unlock.unlocked_names(db_session, vault_id, item_type)

        recipes: list[CraftingRecipeRead] = []
        for entry in self._catalog(item_type):
            if not entry.get("craftable", False):
                continue
            recipe_name = str(entry["name"])
            if item_type == "theme":
                unlocked = True
                owned = self._theme_style(entry) in crafted_styles
                hint = None
            else:
                unlocked = not is_gated(entry) or recipe_name in unlocked_names
                owned = False
                hint = None if unlocked else unlock_hint(entry)
            rarity = RarityEnum(entry["rarity"])
            junk_cost, caps_cost = self._cost(rarity)
            craft_types = self.craft_types(entry)
            _, shortfall = self._spend_plan(junk, rarity, craft_types)
            missing = sum(shortfall.values())
            required_stat = self._required_stat(entry)
            ability_sum = sum(int(getattr(dweller, required_stat, 0) or 0) for dweller in crew)
            materials = game_config.crafting.junk_recipe(rarity.value)
            recipes.append(
                CraftingRecipeRead(
                    name=recipe_name,
                    item_type=item_type,
                    rarity=rarity,
                    value=entry.get("value"),
                    stat=required_stat,
                    junk_types=craft_types,
                    junk_materials=materials,
                    # Tiers compete for the same stock, so report what this recipe's stock can actually fill.
                    available_junk={
                        material: needed - shortfall.get(material, 0) for material, needed in materials.items()
                    },
                    ability_sum=ability_sum,
                    duration_seconds=self.order_duration_seconds(rarity, ability_sum),
                    junk_cost=junk_cost,
                    caps_cost=caps_cost,
                    can_craft=room is not None
                    and unlocked
                    and not owned
                    and missing == 0
                    and vault.bottle_caps >= caps_cost,
                    has_junk=missing == 0,
                    missing_junk=missing,
                    unlocked=unlocked,
                    unlock_hint=None if owned else hint or workshop_hint,
                    style=self._theme_style(entry) if item_type == "theme" else None,
                    owned=owned,
                    damage_min=entry.get("damage_min"),
                    damage_max=entry.get("damage_max"),
                    special=self._special_bonus(entry),
                )
            )

        return sorted(recipes, key=lambda recipe: (_RARITY_ORDER[recipe.rarity], recipe.name))

    @staticmethod
    def _special_bonus(entry: dict[str, Any]) -> dict[str, int]:
        """Non-zero SPECIAL bonuses the crafted item grants; weapons and themes carry none."""
        return {stat: int(entry[stat]) for stat in SPECIAL_STATS if entry.get(stat)}

    @staticmethod
    def _required_stat(entry: dict[str, Any]) -> str:
        """The dweller SPECIAL that speeds this item's craft, from the catalog."""
        return str(entry.get("stat") or "strength").lower()

    @staticmethod
    def order_duration_seconds(rarity: RarityEnum, ability_sum: int) -> int:
        """Base duration for the rarity, shortened by the crew's total in the item's stat.

        Mirrors room production: the item names the stat (pistols want agility),
        and the dwellers working that workshop supply the points.
        """
        base = game_config.crafting.order_seconds(rarity.value)
        speedup = max(0, ability_sum) * game_config.crafting.craft_speed_per_stat
        floor = int(base * game_config.crafting.min_order_fraction)
        return max(floor, int(base / (1 + speedup)))

    @staticmethod
    def _workshop_hint(workshop: str, item_type: str) -> str:
        return f"Build the {workshop} to craft {item_type}s"

    @staticmethod
    async def _workshop_room(db_session: AsyncSession, vault_id: UUID, workshop: str) -> Room | None:
        rooms = await crud.room.get_by_name_pattern(db_session, vault_id, f"%{workshop}%")
        return rooms[0] if rooms else None

    async def start_order(
        self, db_session: AsyncSession, vault_id: UUID, item_name: str, item_type: str
    ) -> CraftingOrder:
        """Queue a craft and consume its materials up front.

        Materials are taken at start, not collection, so the queue cannot be
        filled with orders the vault cannot pay for.
        """
        if item_type not in CRAFTABLE_ITEM_TYPES:
            raise ValidationException(f"Unknown craftable item type: {item_type}")

        vault = await crud.vault.lock_for_update(db_session, vault_id)
        storage = await crud.storage.get_storage_by_vault(db_session, vault_id)
        storage = ensure_found(storage, Storage, vault_id, identifier_type="vault_id")

        workshop = self.workshop_name(item_type)
        room = await self._workshop_room(db_session, vault_id, workshop)
        if room is None:
            raise ValidationException(self._workshop_hint(workshop, item_type))

        entry = await self._find_craftable(item_type, item_name)
        recipe_name = str(entry["name"])
        if item_type == "theme":
            if await crud.vault_theme.is_crafted(db_session, vault_id, self._theme_style(entry)):
                raise ValidationException(f"{recipe_name} has already been crafted")
            if await crud.crafting_order.has_uncollected(db_session, vault_id, "theme", recipe_name):
                raise ValidationException(f"{recipe_name} is already being crafted")
        elif not await recipe_unlock_service.is_unlocked(
            db_session, vault_id=vault_id, item_type=item_type, entry=entry
        ):
            raise ValidationException(f"{recipe_name} is locked. {unlock_hint(entry)}")

        rarity = RarityEnum(entry["rarity"])
        junk_cost, caps_cost = self._cost(rarity)

        spent, shortfall = self._spend_plan(
            await crud.junk.get_in_storage(db_session, storage.id), rarity, self.craft_types(entry)
        )
        if shortfall:
            missing = ", ".join(f"{count} {material}" for material, count in sorted(shortfall.items()))
            raise InsufficientResourcesException(
                resource_name=f"crafting materials ({missing})", resource_amount=sum(shortfall.values())
            )

        if caps_cost:
            await vault_service.withdraw_caps(db_session=db_session, vault_obj=vault, amount=caps_cost, commit=False)
        for junk_item in spent:
            await db_session.delete(junk_item)

        workers = await crud.dweller.get_by_room(db_session, room.id)
        required_stat = self._required_stat(entry)
        ability_sum = sum(int(getattr(dweller, required_stat, 0) or 0) for dweller in workers)
        now = utcnow()
        duration = timedelta(seconds=self.order_duration_seconds(rarity, ability_sum))
        # A workshop has one bench: a new order waits for the bench to clear, so the queue runs in
        # sequence instead of every order racing its own clock from the moment it was paid for.
        starts_at = await self._bench_free_at(db_session, vault_id, item_type, now)
        order = CraftingOrder(
            vault_id=vault_id,
            room_id=room.id,
            item_name=str(entry["name"]),
            item_type=item_type,
            rarity=rarity,
            started_at=starts_at,
            estimated_completion_at=starts_at + duration,
            required_stat=required_stat,
            ability_sum_at_start=ability_sum,
            item_snapshot=dict(entry),
            junk_spent=len(spent),
            caps_spent=caps_cost,
            junk_snapshot=self._junk_snapshot(spent),
        )
        db_session.add(order)
        await db_session.commit()
        await db_session.refresh(order)
        logger.info(
            f"Queued {item_type} '{order.item_name}' ({rarity.value}) for vault {vault_id} "
            f"with {required_stat} {ability_sum} in {self.order_duration_seconds(rarity, ability_sum)}s"
        )
        return order

    async def list_orders(self, db_session: AsyncSession, vault_id: UUID) -> list[CraftingOrder]:
        """Every order for a vault, newest first."""
        orders = await crud.crafting_order.get_by_vault(db_session, vault_id)
        if not any(order.is_active() for order in orders) or await self._paused(db_session, vault_id):
            return orders

        now = utcnow()
        for index, order in enumerate(orders):
            if order.is_active():
                # Project scalar fields only. GET must not persist a completion or load relationships.
                snapshot = CraftingOrder.model_validate(order.model_dump())
                self._advance(snapshot, now)
                orders[index] = snapshot
        return orders

    @staticmethod
    async def _paused(db_session: AsyncSession, vault_id: UUID) -> bool:
        state = await crud.game_state_crud.get_by_vault_id(db_session, vault_id)
        return state is not None and state.is_paused

    async def _effective_status(self, db_session: AsyncSession, order: CraftingOrder) -> CraftingOrderStatus:
        if (
            order.is_active()
            and order.estimated_completion_at <= utcnow()
            and not await self._paused(db_session, order.vault_id)
        ):
            return CraftingOrderStatus.COMPLETED
        return order.status

    @staticmethod
    def _advance(order: CraftingOrder, now: datetime) -> None:
        if now >= order.estimated_completion_at:
            order.status = CraftingOrderStatus.COMPLETED
            order.completed_at = order.estimated_completion_at
            order.progress = 1.0
        elif now <= order.started_at:
            order.progress = 0.0
        else:
            order.progress = (now - order.started_at) / (order.estimated_completion_at - order.started_at)

    async def _bench_free_at(self, db_session: AsyncSession, vault_id: UUID, item_type: str, now: datetime) -> datetime:
        """When this workshop's bench clears: now, or the end of the last order still queued on it.

        Read without a row lock on purpose: the caller already holds the vault lock, which
        serialises starts and cancels, and locking order rows here would invert the lock order
        ``cancel_order`` uses (order, then vault).
        """
        active = await crud.crafting_order.get_active_by_vault(db_session, vault_id)
        ends = [order.estimated_completion_at for order in active if order.item_type == item_type]
        return max([now, *ends])

    async def _rechain_bench(
        self, db_session: AsyncSession, vault_id: UUID, item_type: str, *, order_id: UUID, now: datetime
    ) -> None:
        """Pull a workshop's queue forward after a cancellation frees the bench.

        The order already running keeps its clock. Everything still waiting moves up to start when
        the order before it ends — immediately when the bench is already idle. Durations are kept.
        """
        # Sessions run without autoflush, and the row-locked read below replaces instance state:
        # flush first so the cancellation is what the query sees.
        await db_session.flush()
        active = await crud.crafting_order.get_active_by_vault_for_update(db_session, vault_id, skip_locked=False)
        on_bench = [order for order in active if order.item_type == item_type and order.id != order_id]
        running = [order for order in on_bench if order.started_at <= now]
        cursor = max([now, *(order.estimated_completion_at for order in running)])
        for waiting in sorted((order for order in on_bench if order.started_at > now), key=lambda o: o.started_at):
            duration = waiting.estimated_completion_at - waiting.started_at
            waiting.started_at = cursor
            waiting.estimated_completion_at = cursor + duration
            db_session.add(waiting)
            cursor = waiting.estimated_completion_at

    async def cancel_order(self, db_session: AsyncSession, vault_id: UUID, order_id: UUID) -> CraftingOrder:
        """Cancel an active order and refund the caps and junk it consumed.

        Completed orders must be collected; collected and cancelled orders cannot
        be cancelled again.
        """
        # Lock the vault before any order row: start_order takes the same lock first, and taking the
        # order first while another cancel holds the vault is how two cancels deadlock.
        vault = await crud.vault.lock_for_update(db_session, vault_id)
        order = await crud.crafting_order.get_for_vault_for_update(db_session, order_id, vault_id)
        order = ensure_found(order, CraftingOrder, order_id)
        status = await self._effective_status(db_session, order)
        if status != CraftingOrderStatus.ACTIVE:
            raise ValidationException(f"Only active orders can be cancelled; this order is {status}")

        if order.caps_spent:
            await vault_service.deposit_caps(
                db_session=db_session,
                vault_obj=vault,
                amount=order.caps_spent,
                commit=False,
                emit_event=False,
                track_earnings=False,
            )

        storage = await crud.storage.get_storage_by_vault(db_session, vault_id)
        if storage is not None:
            for snapshot in order.junk_snapshot or self._legacy_junk_refund(order):
                db_session.add(
                    build_junk(
                        name=str(snapshot["name"]),
                        rarity=RarityEnum(snapshot["rarity"]),
                        storage_id=storage.id,
                        value=snapshot.get("value"),
                        description=str(snapshot.get("description") or "Recovered from a cancelled order"),
                        junk_type=JunkTypeEnum(str(snapshot.get("junk_type", "valuables")).lower()),
                        image_url=snapshot.get("image_url"),
                    )
                )

        order.status = CraftingOrderStatus.CANCELLED
        order.cancelled_at = utcnow()
        order.progress = 0.0
        db_session.add(order)
        # The bench is free now; everything behind this order moves up instead of idling.
        await self._rechain_bench(db_session, vault_id, order.item_type, order_id=order.id, now=order.cancelled_at)
        await db_session.commit()
        await db_session.refresh(order)
        logger.info(f"Cancelled {order.item_type} '{order.item_name}' for vault {vault_id}")
        return order

    async def advance_orders(self, db_session: AsyncSession, vault_id: UUID) -> int:
        """Advance the queue one tick; returns how many orders just completed."""
        orders = await crud.crafting_order.get_active_by_vault_for_update(db_session, vault_id)
        if not orders:
            return 0

        now = utcnow()
        completed = 0
        for order in orders:
            self._advance(order, now)
            if order.is_completed():
                completed += 1
            db_session.add(order)

        await db_session.flush()
        return completed

    def _mark_collected(self, order: CraftingOrder) -> None:
        if order.is_active():
            self._advance(order, order.estimated_completion_at)
        order.status = CraftingOrderStatus.COLLECTED

    async def collect_order(self, db_session: AsyncSession, vault_id: UUID, order_id: UUID) -> CraftResultRead:
        """Move a finished order's item into storage."""
        # Vault lock before the order row, the same order cancel_order and start_order use.
        await crud.vault.lock_for_update(db_session, vault_id)
        order = await crud.crafting_order.get_for_vault_for_update(db_session, order_id, vault_id)
        order = ensure_found(order, CraftingOrder, order_id)
        if await self._effective_status(db_session, order) != CraftingOrderStatus.COMPLETED:
            raise ValidationException("Order is not ready to collect")

        snapshot = order.item_snapshot or {}

        if order.item_type == "theme":
            style = self._theme_style(snapshot)
            await crud.vault_theme.mark_crafted(db_session, vault_id=vault_id, style=style)
            self._mark_collected(order)
            db_session.add(order)
            await db_session.commit()
            await event_bus.emit(GameEvent.THEME_CRAFTED, vault_id, {"style": style, "name": order.item_name})
            logger.info(f"Crafted theme '{order.item_name}' ({style}) for vault {vault_id}")
            return CraftResultRead(
                item_type=order.item_type,
                item_id=None,
                name=order.item_name,
                rarity=order.rarity,
                junk_spent=order.junk_spent,
                caps_spent=order.caps_spent,
            )

        storage = await crud.storage.get_storage_by_vault(db_session, vault_id)
        storage = ensure_found(storage, Storage, vault_id, identifier_type="vault_id")
        info = await crud.storage.get_storage_info(db_session, storage.id)
        if info["max_space"] - info["used_space"] < 1:
            raise ResourceConflictException("Storage is full")

        # Build from the snapshot the order was paid for, not the live catalog.
        crafted = (
            build_weapon(snapshot, order.rarity, storage.id)
            if order.item_type == "weapon"
            else build_outfit(snapshot, order.rarity, storage.id)
        )
        db_session.add(crafted)
        self._mark_collected(order)
        db_session.add(order)
        await db_session.commit()
        await db_session.refresh(crafted)

        await event_bus.emit(GameEvent.ITEM_COLLECTED, vault_id, {"item_type": order.item_type, "amount": 1})
        logger.info(f"Collected {order.item_type} '{crafted.name}' ({order.rarity.value}) for vault {vault_id}")

        return CraftResultRead(
            item_type=order.item_type,
            item_id=crafted.id,
            name=crafted.name,
            rarity=order.rarity,
            junk_spent=order.junk_spent,
            caps_spent=order.caps_spent,
        )


crafting_service = CraftingService()
