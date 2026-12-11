"""Canterbury Commons caravan merchants: who visits, in what order, and what the cart hauls.

Who visits is a pure function of ``(place, visit window)``. ``VaultLocationState.shopping_available_at``
already marks the window, so rotation needs no table, no scheduler and no migration — and the map read
and the settlement compute the same merchant, so an offer cannot promise one trader and deliver another.

Stock is seeded from that same window with a hash, never ``random``: a settlement can be retried, and a
retry must ship exactly what the first attempt would have.
"""

from __future__ import annotations

import hashlib
import zlib
from dataclasses import dataclass
from datetime import UTC, datetime

from app.core.game_config import game_config
from app.services.catalog_service import load_outfits, load_weapons
from app.utils.place_groups import load_caravan_merchants, load_chem_band, shipment_items
from app.utils.places import normalize_place_name
from app.utils.time import as_utc

CARAVAN_ORDER: tuple[str, ...] = ("doc_hoff", "crazy_wolfgang", "crow", "lucky_harith")

# Rarity ceiling order for ``stock_max_rarity``; an unknown ceiling sells nothing rather than everything.
_RARITY_RANK = {"common": 1, "rare": 2, "legendary": 3}
_GEAR_LOADERS = {"outfit": load_outfits, "weapon": load_weapons}

# Doc Hoff sells chems and has no catalog: stimpaks are the vault's numeric resource, so his cart is
# the stimpak grant path. Name and value match the loot calculator's own entry; rarity is the lowercase
# form the caravan shipment already writes.
_STIMPAK = ("Stimpak", "common", 50)

_EPOCH = datetime(1970, 1, 1, tzinfo=UTC)


@dataclass(frozen=True)
class CaravanMerchant:
    """One traveller on the Canterbury circuit."""

    id: str
    name: str
    title: str
    specialty: str


@dataclass(frozen=True)
class StockLine:
    """One cart line: a single SKU, how many of it, and what one is worth."""

    item_name: str
    rarity: str
    item_type: str
    quantity: int
    unit_value: int


def merchants() -> tuple[CaravanMerchant, ...]:
    """The circuit in rotation order, read from the settlement trade catalog."""
    roster = {str(raw["id"]): raw for raw in load_caravan_merchants()}
    return tuple(
        CaravanMerchant(
            id=merchant_id,
            name=str(roster[merchant_id]["name"]),
            title=str(roster[merchant_id]["title"]),
            specialty=str(roster[merchant_id]["specialty"]),
        )
        for merchant_id in CARAVAN_ORDER
    )


def merchant_for(place_key: str, window_start: datetime | None) -> CaravanMerchant:
    """The merchant visiting ``place_key`` in the window that starts at ``window_start``.

    ``window_start`` is the place's ``shopping_available_at`` — None before the first trade, which reads
    as the epoch. The place offset staggers the circuit so neighbouring settlements rarely host the same
    trader, and a settled trip advances the column, which advances the window and the merchant.
    """
    index = _window_index(window_start) + _place_offset(place_key)
    return merchants()[index % len(CARAVAN_ORDER)]


def stock_for(place_key: str, window_start: datetime | None, entry: dict) -> list[StockLine]:
    """What the visiting merchant unloads here: one cart line, always a full one.

    Junk takes the place's band as the quantity; gear is one picked SKU at ``max(1, band_low)`` units —
    one cart, one SKU, still bounded by the band. Chems ride their own band (``caravan.chem_band``):
    stimpaks are consumables a dweller carries, not crafting material, so the per-place shipment band
    would under-scale them by an order of magnitude. A gear merchant whose catalog holds nothing under
    ``stock_max_rarity`` falls back to the place's junk shipment rather than an empty cart: the map
    offers the trade and the fee is charged at departure, so an empty cart would sell nothing for caps.
    """
    merchant = merchant_for(place_key, window_start)
    digest = _seed(place_key, _window_index(window_start), merchant.id)
    low, high = entry["band"]

    if merchant.specialty == "chems":
        name, rarity, value = _STIMPAK
        chem_low, chem_high = load_chem_band()
        return [StockLine(name, rarity, "stimpak", _quantity(digest, chem_low, chem_high), value)]
    if merchant.specialty == "junk":
        return _junk_line(str(entry["material"]), digest, low, high)

    candidates = _gear_catalog(merchant.specialty)
    if not candidates:
        return _junk_line(str(entry["material"]), digest, low, high)
    item = candidates[_roll(digest, len(candidates))]
    return [
        StockLine(str(item["name"]), str(item["rarity"]).lower(), merchant.specialty, max(1, low), int(item["value"]))
    ]


def _junk_line(material: str, digest: bytes, low: int, high: int) -> list[StockLine]:
    """The place's junk shipment: the junk merchant's cart, and the fallback for gear with none."""
    common = shipment_items(material)
    if not common:
        return []
    item = common[_roll(digest, len(common))]
    return [StockLine(item.name, "common", "junk", _quantity(digest, low, high), int(item.value))]


def _window_index(window_start: datetime | None) -> int:
    """Absolute rotation window for a visit stamp; the epoch stands in for "never traded"."""
    hours = game_config.caravan.rotation_hours
    start = _EPOCH if window_start is None else as_utc(window_start)
    return int(start.timestamp()) // (hours * 3600)


def _place_offset(place_key: str) -> int:
    """Stable per-place stagger across the circuit (crc32, not ``hash``, which varies per process)."""
    return zlib.crc32(normalize_place_name(place_key).encode()) % len(CARAVAN_ORDER)


def _seed(place_key: str, window_index: int, merchant_id: str) -> bytes:
    """Digest of the window, so stock cannot be rerolled by retrying the settlement."""
    return hashlib.sha256(f"{normalize_place_name(place_key)}|{window_index}|{merchant_id}".encode()).digest()


def _roll(digest: bytes, size: int) -> int:
    return int.from_bytes(digest[:8], "big") % size


def _quantity(digest: bytes, low: int, high: int) -> int:
    return low + int.from_bytes(digest[8:16], "big") % (high - low + 1)


def _gear_catalog(specialty: str) -> list[dict]:
    """Catalog entries for a gear merchant under the rarity ceiling, in a stable name order."""
    loader = _GEAR_LOADERS.get(specialty)
    if loader is None:
        return []
    ceiling = _RARITY_RANK.get(game_config.caravan.stock_max_rarity.lower(), 0)
    eligible = [
        item for item in loader() if _RARITY_RANK.get(str(item["rarity"]).lower(), len(_RARITY_RANK) + 1) <= ceiling
    ]
    # load_outfits globs a directory, so file order is not guaranteed across filesystems.
    return sorted(eligible, key=lambda item: str(item["name"]))
