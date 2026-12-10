"""Caravan shipment catalog (issue 1493): content rules, not behavior."""

import json

import pytest

from app.core.enums import JunkTypeEnum
from app.core.game_config import game_config
from app.utils.place_groups import (
    TRADE_FILE,
    TRADE_GROUPS,
    get_place_group,
    group_for_place_name,
    load_caravan_merchants,
    load_settlement_trade,
    seeded_place_groups,
    trade_entry,
    trade_terms,
)


def _entries() -> list[dict]:
    return json.loads(TRADE_FILE.read_text(encoding="utf-8"))["places"]


def _write(tmp_path, entries: list[dict], monkeypatch: pytest.MonkeyPatch) -> None:
    scratch = tmp_path / "settlement_trade.json"
    scratch.write_text(json.dumps({"places": entries}), encoding="utf-8")
    load_settlement_trade.cache_clear()
    monkeypatch.setattr("app.utils.place_groups.TRADE_FILE", scratch)


def test_every_tradeable_place_has_one_shipment() -> None:
    trade = load_settlement_trade()
    tradeable = {name for name, group in seeded_place_groups().items() if group in TRADE_GROUPS}

    assert set(trade) == tradeable
    assert len({entry["place"] for entry in trade.values()}) == len(trade)


def test_shipments_are_common_material_with_a_clearable_benchmark() -> None:
    junk = {member.value for member in JunkTypeEnum}

    for entry in _entries():
        assert entry["material"] in junk
        low, high = entry["band"]
        assert 1 <= low <= high <= 10
        benchmark = get_place_group(group_for_place_name(entry["comparable"]))
        assert benchmark is not None, entry["comparable"]
        assert benchmark["clearable"] is True, entry["comparable"]


def test_every_material_is_reachable_somewhere() -> None:
    """A material nobody ships cannot be the reason a player picks a settlement."""
    shipped = {entry["material"] for entry in _entries()}
    assert shipped == {member.value for member in JunkTypeEnum}


def test_trade_lookup_is_by_place_name_and_silent_when_untradeable() -> None:
    megaton = trade_entry("Megaton")
    assert megaton is not None
    assert megaton["material"] == "steel"
    assert trade_entry("megaton") is not None
    assert trade_entry("Concord") is None  # a clearable ruin, never a caravan destination
    assert trade_entry("Vault 101") is None


def test_trade_terms_are_flat_per_tier() -> None:
    shopping = game_config.exploration.shopping

    assert trade_terms(get_place_group("settlement")) == (
        shopping.caps_cost_settlement,
        shopping.revisit_hours_settlement,
    )
    assert trade_terms(get_place_group("city")) == (shopping.caps_cost_city, shopping.revisit_hours_city)
    assert trade_terms(get_place_group("factory")) == (0, 0)
    assert trade_terms(None) == (0, 0)


def test_a_material_without_a_common_item_is_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    """A shipment must name a material the resolver can actually ship, not just a valid enum value."""
    from types import SimpleNamespace

    from app.utils import place_groups
    from app.utils.static_data import game_data_store

    without_common = [item for item in game_data_store.junk_items if str(item.rarity).lower() != "common"]
    monkeypatch.setattr("app.utils.static_data.game_data_store", SimpleNamespace(junk_items=without_common))
    place_groups.load_settlement_trade.cache_clear()
    try:
        with pytest.raises(ValueError, match="no common junk item"):
            place_groups.load_settlement_trade()
    finally:
        place_groups.load_settlement_trade.cache_clear()


@pytest.mark.parametrize(
    ("mutate", "match"),
    [
        (lambda entries: entries[0].update(material="gold"), "known junk material"),
        (lambda entries: entries[0].update(band=[0, 2]), "integer band"),
        (lambda entries: entries[0].update(band=[3, 2]), "integer band"),
        (lambda entries: entries[0].update(comparable="Diamond City"), "clearable comparable site"),
        (lambda entries: entries[0].update(place="Concord"), "settlement or city seed place"),
        (lambda entries: entries.append(dict(entries[0])), "Duplicate caravan shipment"),
        (lambda entries: entries.pop(), "without a shopping-trip shipment"),
    ],
)
def test_invalid_catalog_is_rejected(tmp_path, mutate, match: str, monkeypatch: pytest.MonkeyPatch) -> None:
    entries = _entries()
    mutate(entries)
    _write(tmp_path, entries, monkeypatch)
    try:
        with pytest.raises(ValueError, match=match):
            load_settlement_trade()
    finally:
        monkeypatch.undo()
        load_settlement_trade.cache_clear()


def test_merchant_roster_is_the_rotation_order() -> None:
    """The roster is content and ``CARAVAN_ORDER`` is the route: they must name the same four traders."""
    from app.services.exploration.caravan_merchants import CARAVAN_ORDER

    roster = load_caravan_merchants()

    assert sorted(merchant["id"] for merchant in roster) == sorted(CARAVAN_ORDER)
    assert len({merchant["specialty"] for merchant in roster}) == len(roster)


def _write_roster(tmp_path, roster: list[dict], monkeypatch: pytest.MonkeyPatch) -> None:
    scratch = tmp_path / "settlement_trade.json"
    scratch.write_text(json.dumps({"caravan_merchants": roster}), encoding="utf-8")
    load_caravan_merchants.cache_clear()
    monkeypatch.setattr("app.utils.place_groups.TRADE_FILE", scratch)


@pytest.mark.parametrize(
    ("mutate", "match"),
    [
        (lambda roster: roster.pop(), "must list exactly"),
        (lambda roster: roster[1].update(id="doc_hoff"), "must list exactly"),
        (lambda roster: roster[1].update(specialty="chems"), "specialties must be unique"),
        (lambda roster: roster[0].update(name=""), "needs a name and title"),
    ],
)
def test_invalid_merchant_roster_is_rejected(tmp_path, mutate, match: str, monkeypatch: pytest.MonkeyPatch) -> None:
    roster = [dict(merchant) for merchant in load_caravan_merchants()]
    mutate(roster)
    _write_roster(tmp_path, roster, monkeypatch)
    try:
        with pytest.raises(ValueError, match=match):
            load_caravan_merchants()
    finally:
        monkeypatch.undo()
        load_caravan_merchants.cache_clear()
