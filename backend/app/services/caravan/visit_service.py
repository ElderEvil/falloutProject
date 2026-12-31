"""The visiting caravan: a derived schedule over a frozen shelf.

Arrival is a pure function of the vault and the clock — a period index plus a crc32 offset — so
there is no cron and no stored arrival, and the page can always name the next caravan. The shelf
cannot be derived: what the trader brought and what has sold must survive a retried request, so the
first read inside a window freezes a ``CaravanVisit`` row and every later read uses it. Stock is
seeded from the window with SHA-256, never ``random``, so two requests cannot see two carts.
"""

from __future__ import annotations

import hashlib
import zlib
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy.exc import IntegrityError

from app.core.event_bus import GameEvent, event_bus
from app.core.game_config import game_config
from app.crud import junk, outfit, weapon
from app.crud.caravan_visit import caravan_visit_crud
from app.crud.dweller import dweller as dweller_crud
from app.crud.storage import storage as storage_crud
from app.crud.vault import vault as vault_crud
from app.models.caravan_visit import CaravanVisit
from app.options.races import can_use_radaway
from app.schemas.caravan import (
    CaravanMerchantRead,
    CaravanVisitBuyRead,
    CaravanVisitStateRead,
    CaravanVisitStockLineRead,
)
from app.services.catalog_service import load_junk_items, load_outfits, load_weapons
from app.services.exploration.caravan_merchants import CARAVAN_ORDER, CaravanMerchant, merchants
from app.services.rewards.items import grant_item
from app.services.rewards.resources import MEDICATION_CARRY_LIMIT, MEDICATION_STOCK_FIELD
from app.services.vault.economy import withdraw_caps
from app.utils.exceptions import ResourceConflictException, ValidationException, ensure_found
from app.utils.reward_delivery import defer_reward_delivery
from app.utils.time import utcnow

if TYPE_CHECKING:
    from sqlmodel.ext.asyncio.session import AsyncSession

    from app.models.vault import Vault

_RARITY_RANK = {"common": 1, "rare": 2, "legendary": 3}
_GEAR_LOADERS = {"outfit": load_outfits, "weapon": load_weapons}
# Doc Hoff has no catalog: the vault's numeric medicines are his cart, valued as the loot calculator
# values them. ``grant_item`` routes these names to the stimpak/radaway stock paths by name.
_CHEMS = (
    {"name": "Stimpak", "rarity": "common", "item_type": "stimpak", "value": 50},
    {"name": "RadAway", "rarity": "common", "item_type": "radaway", "value": 50},
)

# Chems are handed to a dweller rather than a shelf, so a vault with nobody in it cannot take them.
_MEDICATION_TYPES = frozenset({"stimpak", "radaway"})


@dataclass(frozen=True)
class CaravanSchedule:
    """The window the page is about: the one now, or the next one to come."""

    merchant: CaravanMerchant
    arrival: datetime
    departure: datetime
    in_town: bool


def schedule_for(vault_id: UUID, now: datetime) -> CaravanSchedule:
    """The visit covering ``now``, else the next arrival; both follow from the period, not from state."""
    config = game_config.caravan
    index = int(now.timestamp()) // (config.arrival_period_hours * 3600)
    merchant, arrival, departure = _window(vault_id, index)
    if now >= departure:
        merchant, arrival, departure = _window(vault_id, index + 1)
        return CaravanSchedule(merchant, arrival, departure, in_town=False)
    return CaravanSchedule(merchant, arrival, departure, in_town=arrival <= now)


async def current_visit(db_session: AsyncSession, vault: Vault) -> CaravanVisit | None:
    """The window's row, frozen on the first read inside it; None while the caravan is away."""
    vault_id = vault.id
    schedule = schedule_for(vault_id, utcnow())
    if not schedule.in_town:
        return None
    visit = await caravan_visit_crud.get_by_window(db_session, vault_id, schedule.arrival)
    if visit is not None:
        return visit
    from app.services.world_event_service import world_event_service

    week = await world_event_service.week_at(db_session, schedule.arrival)
    visit = CaravanVisit(
        vault_id=vault_id,
        merchant_id=schedule.merchant.id,
        window_start=schedule.arrival,
        window_end=schedule.departure,
        # The price follows the week the caravan arrived in, frozen with the shelf.
        stock=_stock_for(vault_id, schedule, week.caravan_price if week else 1),
        sold={},
    )
    db_session.add(visit)
    try:
        await db_session.commit()
    except IntegrityError:
        # A concurrent first read won the window; its row is the shelf, not ours.
        await db_session.rollback()
        # The rollback expires `vault`; reload it before later state/buy reads its caps.
        await db_session.refresh(vault)
        frozen = await caravan_visit_crud.get_by_window(db_session, vault_id, schedule.arrival)
        return ensure_found(frozen, CaravanVisit, identifier=vault_id, identifier_type="vault_id")
    return visit


#: The catalogue behind each cart line's art. Chems have none and fall back to a glyph.
_IMAGE_CRUD: dict[str, Any] = {"weapon": weapon, "outfit": outfit, "junk": junk}


async def _cart_images(db_session: AsyncSession, lines: list[dict[str, Any]]) -> dict[str, str | None]:
    """Picture per SKU, read off the catalogue row the cart was drawn from: one query per item type."""
    names_by_type: dict[str, set[str]] = {}
    for line in lines:
        item_type = str(line["item_type"])
        if item_type in _IMAGE_CRUD:
            names_by_type.setdefault(item_type, set()).add(str(line["item_name"]))
    images: dict[str, str | None] = {}
    for item_type, names in names_by_type.items():
        images.update(await _IMAGE_CRUD[item_type].image_urls_by_name(db_session, sorted(names)))
    return images


async def state(db_session: AsyncSession, vault: Vault) -> CaravanVisitStateRead:
    """The page payload: the trader, the shelf with remaining counts, and the next arrival."""
    visit = await current_visit(db_session, vault)
    if visit is None:
        schedule = schedule_for(vault.id, utcnow())
        return CaravanVisitStateRead(
            status="away",
            merchant=_merchant_read(schedule.merchant.id),
            next_arrival_at=schedule.arrival,
            bottle_caps=vault.bottle_caps,
        )
    images = await _cart_images(db_session, visit.stock)
    return CaravanVisitStateRead(
        status="in_town",
        merchant=_merchant_read(visit.merchant_id),
        departure_at=visit.window_end,
        next_arrival_at=schedule_for(vault.id, visit.window_end).arrival,
        stock=[
            CaravanVisitStockLineRead(
                item_name=line["item_name"],
                rarity=line["rarity"],
                item_type=line["item_type"],
                quantity=line["quantity"],
                remaining=line["quantity"] - visit.sold.get(line["item_name"], 0),
                unit_price=line["unit_price"],
                image_url=images.get(str(line["item_name"])),
            )
            for line in visit.stock
        ],
        bottle_caps=vault.bottle_caps,
    )


async def buy(db_session: AsyncSession, vault: Vault, item_name: str, quantity: int) -> CaravanVisitBuyRead:
    """Take one SKU off the cart: charge the price and grant the item in one transaction."""
    visit = await current_visit(db_session, vault)
    if visit is None:
        raise ValidationException("The caravan is not in town")
    # current_visit may have committed a freshly frozen shelf, so a concurrent buy can already
    # have moved sold. Lock the visit and wallet before validating stock and caps.
    visit_id = visit.id
    locked_visit = await caravan_visit_crud.get_for_update(db_session, visit_id)
    visit = ensure_found(locked_visit, CaravanVisit, identifier=visit_id)
    locked_vault = await vault_crud.get_for_update(db_session, vault.id)
    if locked_vault is None:
        raise ValidationException("The vault no longer exists")
    vault = locked_vault

    line = next((entry for entry in visit.stock if entry["item_name"] == item_name), None)
    if line is None:
        raise ValidationException("The caravan does not carry that")
    sold = visit.sold.get(item_name, 0)
    remaining = line["quantity"] - sold
    if quantity < 1:
        raise ValidationException("Buy at least one")
    if quantity > remaining:
        raise ValidationException(f"The caravan has {remaining} left")

    cost = line["unit_price"] * quantity
    await _ensure_can_receive(db_session, vault, line, quantity)
    await withdraw_caps(db_session=db_session, vault_obj=vault, amount=cost, commit=False)
    # Deferred: the caps debit is uncommitted, and a collection event would hand a second session the
    # vault lock this transaction holds. One commit at the end also makes the sale all-or-nothing.
    async with defer_reward_delivery(db_session):
        granted = await grant_item(
            db_session,
            vault.id,
            {
                "item_name": item_name,
                "rarity": line["rarity"],
                "item_type": line["item_type"],
                # One grant call for the whole purchase: the quantity is what left the cart.
                "quantity": quantity,
            },
        )
    if granted.get("amount", 0) < quantity:
        raise ResourceConflictException("The vault could not receive the purchase")
    # Reassign rather than mutate: a JSON column only reports a change on assignment.
    visit.sold = {**visit.sold, item_name: sold + quantity}
    db_session.add(visit)
    from app.services.world_event_service import world_event_service

    await world_event_service.record_contribution(db_session, vault.id, quantity, kind="caravan")
    await db_session.commit()
    # The deferred grant suppressed ITEM_COLLECTED; deliver it once the caps and item are durable.
    await event_bus.emit(GameEvent.ITEM_COLLECTED, vault.id, {"item_type": line["item_type"], "amount": quantity})
    await db_session.refresh(vault)
    return CaravanVisitBuyRead(
        item_name=item_name,
        quantity=quantity,
        caps_spent=cost,
        bottle_caps=vault.bottle_caps,
        remaining=remaining - quantity,
    )


async def _ensure_can_receive(db_session: AsyncSession, vault: Vault, line: dict[str, Any], quantity: int) -> None:
    """Refuse a sale the vault cannot take, because caps must never leave for goods that vanish.

    Chems are handed to a dweller and storage items need a free slot; an empty vault can take
    neither, and charging first would take the caps and drop the purchase on the floor.
    """
    if line["item_type"] in _MEDICATION_TYPES:
        field = MEDICATION_STOCK_FIELD[line["item_type"]]
        carriers = list(await dweller_crud.get_all_by_vault(db_session, vault.id))
        if field == "radaway":
            carriers = [dweller for dweller in carriers if can_use_radaway(dweller)]
        if not carriers:
            raise ValidationException("Nobody in the vault can carry chems yet")
        # Room, not presence: a dweller at the ceiling cannot take one more, and charging would buy nothing.
        room = sum(MEDICATION_CARRY_LIMIT - (getattr(dweller, field) or 0) for dweller in carriers)
        if room < quantity:
            raise ValidationException(f"The vault can carry {max(room, 0)} more of that chem")
        return
    storage = await storage_crud.get_by_vault(db_session, vault.id)
    if storage is None:
        raise ValidationException("No shelf space in storage for that")
    available = await storage_crud.get_available_space(db_session, storage.id)
    if available < quantity:
        raise ValidationException("No shelf space in storage for that")


def _window(vault_id: UUID, period_index: int) -> tuple[CaravanMerchant, datetime, datetime]:
    """One period's window: a crc32 offset inside the slack, and a merchant that advances with it."""
    config = game_config.caravan
    period_start = datetime.fromtimestamp(period_index * config.arrival_period_hours * 3600, tz=UTC)
    slack_hours = config.arrival_period_hours - config.stay_hours
    offset = zlib.crc32(f"{vault_id}:{period_index}".encode()) % slack_hours
    arrival = period_start + timedelta(hours=offset)
    stagger = zlib.crc32(str(vault_id).encode()) % len(CARAVAN_ORDER)
    return (
        merchants()[(period_index + stagger) % len(CARAVAN_ORDER)],
        arrival,
        arrival + timedelta(hours=config.stay_hours),
    )


def _stock_for(vault_id: UUID, schedule: CaravanSchedule, price_factor: float = 1) -> list[dict[str, Any]]:
    """``stock_size`` distinct SKUs, picked by a hash of the window so a retry cannot reroll the shelf."""
    seed = f"{vault_id}|{int(schedule.arrival.timestamp())}|{schedule.merchant.id}"
    picked = sorted(_catalog(schedule.merchant.specialty), key=lambda entry: _digest(seed, str(entry["name"])))
    return [
        {
            "item_name": str(entry["name"]),
            "rarity": str(entry["rarity"]).lower(),
            "item_type": str(entry["item_type"]),
            "quantity": 1 + int.from_bytes(_digest(seed, str(entry["name"]))[:4], "big") % 3,
            "unit_price": _unit_price(int(entry["value"]), price_factor),
        }
        for entry in picked[: game_config.caravan.stock_size]
    ]


def _unit_price(value: int, price_factor: float) -> int:
    return max(1, round(value * game_config.caravan.price_multiplier * price_factor))


def _catalog(specialty: str) -> list[dict[str, Any]]:
    """The merchant's sellable catalog under ``stock_max_rarity``, in a stable name order."""
    if specialty == "chems":
        return [dict(entry) for entry in _CHEMS]
    loader = _GEAR_LOADERS.get(specialty)
    entries = loader() if loader is not None else load_junk_items()
    item_type = specialty if loader is not None else "junk"
    ceiling = _RARITY_RANK.get(game_config.caravan.stock_max_rarity.lower(), 0)
    eligible = [
        {"name": entry["name"], "rarity": entry["rarity"], "item_type": item_type, "value": int(entry["value"])}
        for entry in entries
        if _RARITY_RANK.get(str(entry["rarity"]).lower(), len(_RARITY_RANK) + 1) <= ceiling
    ]
    # load_outfits globs a directory, so file order is not guaranteed across filesystems.
    return sorted(eligible, key=lambda entry: str(entry["name"]))


def _digest(seed: str, name: str) -> bytes:
    """A stable per-SKU digest: the shelf's order and quantities, never ``random``."""
    return hashlib.sha256(f"{seed}|{name}".encode()).digest()


def _merchant_read(merchant_id: str) -> CaravanMerchantRead | None:
    """The roster entry for an id the page must name, or None when the catalog no longer lists it."""
    for merchant in merchants():
        if merchant.id == merchant_id:
            return CaravanMerchantRead(
                id=merchant.id, name=merchant.name, title=merchant.title, specialty=merchant.specialty
            )
    return None
