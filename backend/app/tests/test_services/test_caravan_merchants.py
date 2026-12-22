"""Caravan merchant rotation and stock: who visits, and what the one cart carries.

The economy rule under test: the visitor and the cart are a pure function of the visit window, so the
map offer, a settlement and a retried settlement all agree, and every specialty is reachable.
"""

import random
from datetime import UTC, datetime, timedelta

import pytest

from app.core.game_config import game_config
from app.services.exploration.caravan_merchants import (
    CARAVAN_ORDER,
    merchant_for,
    merchants,
    stock_for,
)
from app.utils.place_groups import load_chem_band, shipment_items, trade_entry

ROTATION = timedelta(hours=game_config.caravan.rotation_hours)


def _entry(place: str) -> dict:
    entry = trade_entry(place)
    if entry is None:
        raise AssertionError(f"{place} does not trade")
    return entry


def _window_for(place: str, merchant_id: str) -> datetime:
    """A window start where ``merchant_id`` visits ``place``; the circuit repeats every four windows."""
    start = datetime(2026, 1, 1, tzinfo=UTC)
    for step in range(len(CARAVAN_ORDER)):
        window = start + ROTATION * step
        if merchant_for(place, window).id == merchant_id:
            return window
    raise AssertionError(f"{merchant_id} never visits {place}")


def test_rotation_is_deterministic_and_rng_free() -> None:
    """Settlement can be retried, so neither the visitor nor the cart may depend on RNG state."""
    window = datetime(2026, 1, 1, 3, tzinfo=UTC)
    entry = _entry("Megaton")

    random.seed(1)
    first = (merchant_for("Megaton", window), stock_for("Megaton", window, entry))
    random.seed(9999)
    second = (merchant_for("Megaton", window), stock_for("Megaton", window, entry))

    assert first == second
    # Place names reach here from a location row, so casing must not move the merchant.
    assert merchant_for("megaton", window) == merchant_for("Megaton", window)


def test_every_specialty_visits_within_one_cycle() -> None:
    """Four consecutive windows must reach all four merchants, or a specialty would be unbuyable here."""
    start = datetime(2026, 1, 1, tzinfo=UTC)
    visited = [merchant_for("Megaton", start + ROTATION * step) for step in range(len(CARAVAN_ORDER))]

    assert {merchant.id for merchant in visited} == set(CARAVAN_ORDER)
    assert {merchant.specialty for merchant in visited} == {"chems", "junk", "outfit", "weapon"}
    assert [merchant.id for merchant in merchants()] == list(CARAVAN_ORDER)


@pytest.mark.parametrize("place", ["Megaton", "Big Town", "Rivet City"])
def test_junk_merchant_ships_the_places_own_material(place: str) -> None:
    entry = _entry(place)
    window = _window_for(place, "crazy_wolfgang")
    shipped = stock_for(place, window, entry)

    assert [line.item_type for line in shipped] == ["junk"]
    assert shipped[0].item_name in {item.name for item in shipment_items(entry["material"])}
    assert entry["band"][0] <= shipped[0].quantity <= entry["band"][1]
    assert shipped[0].unit_value > 0


def test_doc_hoff_ships_stimpaks_within_his_own_band() -> None:
    """Chems have no catalog: his cart is the numeric stimpak grant, sized as a supply rather than material.

    Chems are consumed by dwellers, not spent on crafting, so they ride ``caravan.chem_band`` instead of
    the per-place shipment band: 3-6 stimpaks is real value for a 150-cap settlement fee, where 1-2 was not.
    """
    entry = _entry("Megaton")
    window = _window_for("Megaton", "doc_hoff")
    shipped = stock_for("Megaton", window, entry)
    low, high = load_chem_band()

    assert [(line.item_name, line.item_type) for line in shipped] == [("Stimpak", "stimpak")]
    assert low <= shipped[0].quantity <= high
    assert high > entry["band"][1], "the chem band is deliberately wider than the material band"


@pytest.mark.parametrize(("merchant_id", "specialty"), [("crow", "outfit"), ("lucky_harith", "weapon")])
def test_gear_merchant_ships_one_bounded_sku(merchant_id: str, specialty: str) -> None:
    """One cart, one SKU: the whole cart is a single picked catalog item at ``max(1, band_low)`` units."""
    entry = _entry("Megaton")
    window = _window_for("Megaton", merchant_id)
    shipped = stock_for("Megaton", window, entry)

    assert len(shipped) == 1
    assert shipped[0].item_type == specialty
    assert shipped[0].quantity == max(1, entry["band"][0])
    assert shipped[0].rarity in {"common", "rare"}
    assert shipped[0].unit_value > 0


def test_the_rarity_ceiling_bounds_gear_stock(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(game_config.caravan, "stock_max_rarity", "common")
    entry = _entry("Megaton")
    shipped = stock_for("Megaton", _window_for("Megaton", "crow"), entry)

    assert [line.rarity for line in shipped] == ["common"]


def test_an_unusable_ceiling_falls_back_to_the_places_junk(monkeypatch: pytest.MonkeyPatch) -> None:
    """A gear merchant with nothing under the ceiling ships the place's junk, never an empty cart.

    The map offers the trade and the fee is charged at departure, so an empty cart would sell nothing.
    """
    monkeypatch.setattr(game_config.caravan, "stock_max_rarity", "not-a-rarity")
    entry = _entry("Megaton")
    shipped = stock_for("Megaton", _window_for("Megaton", "crow"), entry)

    assert [line.item_type for line in shipped] == ["junk"]
    assert shipped[0].item_name in {item.name for item in shipment_items(entry["material"])}
    low, high = entry["band"]
    assert low <= shipped[0].quantity <= high
