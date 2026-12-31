"""The visiting caravan: derived schedule, one frozen shelf per window, and the purchase path."""

from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import pytest
import pytest_asyncio
from sqlmodel import delete, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import JunkTypeEnum, WorldEventStatus
from app.core.game_config import game_config
from app.models.caravan_visit import CaravanVisit
from app.models.dweller import Dweller
from app.models.item import Item
from app.models.junk import Junk
from app.models.outfit import Outfit
from app.models.storage import Storage
from app.models.vault import Vault
from app.models.weapon import Weapon
from app.services.caravan import visit_service
from app.services.catalog_service import load_junk_items, load_outfits, load_weapons, load_world_weeks
from app.services.exploration.caravan_merchants import CARAVAN_ORDER, merchants
from app.services.world_event_service import _week_row, world_event_service
from app.utils.exceptions import InsufficientResourcesException, ValidationException
from app.utils.time import utcnow

CONFIG = game_config.caravan
PERIOD = timedelta(hours=CONFIG.arrival_period_hours)


@pytest_asyncio.fixture(name="caravan_vault")
async def caravan_vault_fixture(async_session: AsyncSession, vault: Vault) -> Vault:
    """The shared vault plus the storage row a grant needs; caps are fixed so a price is arithmetic."""
    async_session.add(Storage(vault_id=vault.id, max_space=100))
    vault.bottle_caps = 5_000
    async_session.add(vault)
    await async_session.commit()
    return vault


def _in_town_now() -> datetime:
    """A moment inside the current window for *any* vault: offsets are 0..slack-1 hours."""
    now = utcnow()
    hours = CONFIG.arrival_period_hours
    period_start = datetime.fromtimestamp(int(now.timestamp()) // (hours * 3600) * hours * 3600, tz=UTC)
    return period_start + timedelta(hours=hours - CONFIG.stay_hours - 1, minutes=30)


def _pin_gear_merchant(monkeypatch: pytest.MonkeyPatch, specialty: str | None = None) -> None:
    """Hold the circuit on a merchant with a shelf: which trader the period lands on is the clock's."""
    merchant = next(
        entry for entry in merchants() if entry.specialty != "chems" and specialty in (None, entry.specialty)
    )
    original = visit_service._window

    def pinned(vault_id: UUID, period_index: int) -> tuple[object, datetime, datetime]:
        _, arrival, departure = original(vault_id, period_index)
        return merchant, arrival, departure

    monkeypatch.setattr(visit_service, "_window", pinned)


async def _fresh_visit(async_session: AsyncSession, vault: Vault) -> CaravanVisit:
    """Drop earlier windows: the suite shares one database, and a frozen shelf outlives a test."""
    await async_session.execute(delete(CaravanVisit).where(CaravanVisit.vault_id == vault.id))
    await async_session.commit()
    visit = await visit_service.current_visit(async_session, vault)
    assert visit is not None
    return visit


def test_arrival_window_is_deterministic_and_differs_per_vault() -> None:
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    vault_id = uuid4()

    first = visit_service.schedule_for(vault_id, now)
    assert visit_service.schedule_for(vault_id, now) == first
    assert first.departure - first.arrival == timedelta(hours=CONFIG.stay_hours)
    assert first.merchant.id in CARAVAN_ORDER

    # The offset staggers the circuit: across vaults the arrivals cannot all coincide.
    assert len({visit_service.schedule_for(uuid4(), now).arrival for _ in range(8)}) > 1


def test_the_trader_rotates_each_period() -> None:
    """Consecutive periods hand the circuit on by one, so four periods show the whole roster."""
    vault_id = uuid4()
    roster = [visit_service._window(vault_id, index)[0].id for index in range(10, 10 + len(CARAVAN_ORDER))]

    assert len(set(roster)) == len(CARAVAN_ORDER)
    assert roster[1] == CARAVAN_ORDER[(CARAVAN_ORDER.index(roster[0]) + 1) % len(CARAVAN_ORDER)]
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    assert visit_service.schedule_for(vault_id, now).merchant.id in roster


def test_stock_never_exceeds_stock_size_and_prices_follow_the_multiplier(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(CONFIG, "price_multiplier", 2.0)
    values = {str(item["name"]): int(item["value"]) for item in load_weapons() + load_outfits() + load_junk_items()}
    values |= {"Stimpak": 50, "RadAway": 50}
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)

    for merchant in merchants():
        schedule = visit_service.CaravanSchedule(
            merchant=merchant,
            arrival=now,
            departure=now + timedelta(hours=CONFIG.stay_hours),
            in_town=True,
        )
        stock = visit_service._stock_for(uuid4(), schedule)
        assert 1 <= len(stock) <= CONFIG.stock_size
        assert len({line["item_name"] for line in stock}) == len(stock)
        assert all(line["quantity"] >= 1 for line in stock)
        assert all(line["unit_price"] == round(values[line["item_name"]] * 2.0) for line in stock)


@pytest.mark.usefixtures("default_world_snapshot")
async def test_get_or_create_returns_the_same_row_twice(
    async_session: AsyncSession, caravan_vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    pinned = _in_town_now()
    monkeypatch.setattr(visit_service, "utcnow", lambda: pinned)

    first = await visit_service.current_visit(async_session, caravan_vault)
    second = await visit_service.current_visit(async_session, caravan_vault)

    assert first is not None
    assert second is not None
    assert first.id == second.id
    rows = (await async_session.execute(select(CaravanVisit).where(CaravanVisit.vault_id == caravan_vault.id))).all()
    assert len(rows) == 1


@pytest.mark.usefixtures("default_world_snapshot")
async def test_buy_deducts_caps_grants_the_item_and_decrements_remaining(
    async_session: AsyncSession, caravan_vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(visit_service, "utcnow", lambda: _in_town_now())
    _pin_gear_merchant(monkeypatch)
    before = caravan_vault.bottle_caps
    visit = await _fresh_visit(async_session, caravan_vault)
    line = visit.stock[0]
    quantity = line["quantity"]

    receipt = await visit_service.buy(async_session, caravan_vault, line["item_name"], quantity)

    assert receipt.caps_spent == line["unit_price"] * quantity
    assert receipt.remaining == 0
    await async_session.refresh(caravan_vault)
    assert (caravan_vault.bottle_caps, receipt.bottle_caps) == (before - line["unit_price"] * quantity,) * 2
    storage = (await async_session.execute(select(Storage).where(Storage.vault_id == caravan_vault.id))).scalar_one()
    await async_session.refresh(storage)
    model = {"junk": Junk, "weapon": Weapon, "outfit": Outfit}.get(line["item_type"], Item)
    granted = (
        await async_session.execute(
            select(model).where(model.name == line["item_name"], model.storage_id == storage.id)
        )
    ).all()
    assert len(granted) == quantity
    state = await visit_service.state(async_session, caravan_vault)
    sold_line = next(entry for entry in state.stock if entry.item_name == line["item_name"])
    assert sold_line.remaining == 0


@pytest.mark.usefixtures("default_world_snapshot")
async def test_bought_junk_keeps_its_catalog_value(
    async_session: AsyncSession, caravan_vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(visit_service, "utcnow", lambda: _in_town_now())
    _pin_gear_merchant(monkeypatch, "junk")
    shovel = next(item for item in load_junk_items() if item["name"] == "Shovel")
    monkeypatch.setattr(visit_service, "load_junk_items", lambda: [shovel])
    visit = await _fresh_visit(async_session, caravan_vault)
    assert visit.stock[0]["unit_price"] != shovel["value"]

    await visit_service.buy(async_session, caravan_vault, "Shovel", 1)

    bought = (
        await async_session.execute(
            select(Junk).join(Storage).where(Junk.name == "Shovel", Storage.vault_id == caravan_vault.id)
        )
    ).scalar_one()
    assert bought.value == shovel["value"]


@pytest.mark.parametrize("week", [None, *load_world_weeks().values()], ids=lambda week: week.key if week else "none")
def test_no_week_sells_below_what_the_vault_can_resell_for(week) -> None:
    factor = week.caravan_price if week else 1
    for item in load_weapons() + load_outfits() + load_junk_items():
        value = int(item["value"])
        assert visit_service._unit_price(value, factor) >= value, item["name"]


@pytest.mark.usefixtures("default_world_snapshot")
async def test_buy_refuses_chems_when_no_dweller_can_carry_them(
    async_session: AsyncSession, caravan_vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Caps must not leave for a stimpak the vault cannot hold: the grant would drop it."""
    monkeypatch.setattr(visit_service, "utcnow", lambda: _in_town_now())
    stimpak = {"item_name": "Stimpak", "rarity": "common", "item_type": "stimpak", "quantity": 2, "unit_price": 50}
    monkeypatch.setattr(visit_service, "_stock_for", lambda vault_id, schedule, price_factor=1: [dict(stimpak)])
    await _fresh_visit(async_session, caravan_vault)
    before = caravan_vault.bottle_caps

    with pytest.raises(ValidationException, match="carry chems"):
        await visit_service.buy(async_session, caravan_vault, "Stimpak", 1)
    await async_session.refresh(caravan_vault)
    assert caravan_vault.bottle_caps == before


def _stock_only_stimpaks(monkeypatch: pytest.MonkeyPatch, quantity: int = 2) -> None:
    """A one-line chem shelf, so a purchase is arithmetic: 50 caps a stimpak."""
    line = {
        "item_name": "Stimpak",
        "rarity": "common",
        "item_type": "stimpak",
        "quantity": quantity,
        "unit_price": 50,
    }
    monkeypatch.setattr(visit_service, "_stock_for", lambda vault_id, schedule, price_factor=1: [dict(line)])


@pytest.mark.usefixtures("default_world_snapshot")
async def test_buy_refuses_chems_a_full_handed_vault_cannot_carry(
    async_session: AsyncSession, caravan_vault: Vault, dweller: Dweller, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A dweller at the ceiling has nowhere to put a stimpak, so the caps must stay in the vault."""
    monkeypatch.setattr(visit_service, "utcnow", lambda: _in_town_now())
    _stock_only_stimpaks(monkeypatch)
    dweller.stimpack = 15
    async_session.add(dweller)
    await async_session.commit()
    await _fresh_visit(async_session, caravan_vault)
    before = caravan_vault.bottle_caps

    with pytest.raises(ValidationException, match="can carry 0 more"):
        await visit_service.buy(async_session, caravan_vault, "Stimpak", 1)
    await async_session.refresh(caravan_vault)
    await async_session.refresh(dweller)
    assert (caravan_vault.bottle_caps, dweller.stimpack) == (before, 15)


@pytest.mark.usefixtures("default_world_snapshot")
async def test_buy_hands_chems_to_a_dweller_below_the_ceiling(
    async_session: AsyncSession, caravan_vault: Vault, dweller: Dweller, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The last legal unit is sellable: one more would exceed the ceiling the settlement ladder enforces."""
    monkeypatch.setattr(visit_service, "utcnow", lambda: _in_town_now())
    _stock_only_stimpaks(monkeypatch)
    dweller.stimpack = 14
    async_session.add(dweller)
    await async_session.commit()
    await _fresh_visit(async_session, caravan_vault)
    before = caravan_vault.bottle_caps

    receipt = await visit_service.buy(async_session, caravan_vault, "Stimpak", 1)

    await async_session.refresh(dweller)
    await async_session.refresh(caravan_vault)
    assert receipt.caps_spent == 50
    assert caravan_vault.bottle_caps == before - 50
    assert dweller.stimpack == 15, "one fits, and it stops at the ceiling"


@pytest.mark.usefixtures("default_world_snapshot")
async def test_buy_late_failure_rolls_back_caps_and_sold(
    async_session: AsyncSession, caravan_vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A grant failure after the debit must leave the caps, the shelf and the event untouched."""
    from unittest.mock import AsyncMock

    monkeypatch.setattr(visit_service, "utcnow", lambda: _in_town_now())
    _pin_gear_merchant(monkeypatch)
    visit = await _fresh_visit(async_session, caravan_vault)
    line = visit.stock[0]
    before = caravan_vault.bottle_caps
    before_sold = dict(visit.sold)

    async def explode(*_args: object, **_kwargs: object) -> dict[str, object]:
        raise RuntimeError("grant failed after the debit")

    emit = AsyncMock()
    monkeypatch.setattr(visit_service, "grant_item", explode)
    monkeypatch.setattr(visit_service.event_bus, "emit", emit)

    with pytest.raises(RuntimeError, match="grant failed after the debit"):
        await visit_service.buy(async_session, caravan_vault, line["item_name"], 1)
    await async_session.rollback()

    await async_session.refresh(caravan_vault)
    await async_session.refresh(visit)
    assert caravan_vault.bottle_caps == before
    assert visit.sold == before_sold
    emit.assert_not_awaited()


@pytest.mark.usefixtures("default_world_snapshot")
async def test_buy_refuses_when_storage_has_no_room(
    async_session: AsyncSession, caravan_vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A full shelf refuses the sale instead of charging for goods that cannot land."""
    monkeypatch.setattr(visit_service, "utcnow", lambda: _in_town_now())
    _pin_gear_merchant(monkeypatch)
    visit = await _fresh_visit(async_session, caravan_vault)
    line = visit.stock[0]
    storage = (await async_session.execute(select(Storage).where(Storage.vault_id == caravan_vault.id))).scalar_one()
    storage.max_space = 0
    async_session.add(storage)
    await async_session.commit()
    before = caravan_vault.bottle_caps

    with pytest.raises(ValidationException, match="No shelf space"):
        await visit_service.buy(async_session, caravan_vault, line["item_name"], 1)
    await async_session.refresh(caravan_vault)
    assert caravan_vault.bottle_caps == before


@pytest.mark.usefixtures("default_world_snapshot")
async def test_buy_refuses_when_away_unknown_over_remaining_or_unaffordable(
    async_session: AsyncSession, caravan_vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(visit_service, "utcnow", lambda: _in_town_now())
    _pin_gear_merchant(monkeypatch)
    visit = await _fresh_visit(async_session, caravan_vault)
    line = visit.stock[0]

    with pytest.raises(ValidationException, match="does not carry that"):
        await visit_service.buy(async_session, caravan_vault, "a rubber chicken", 1)
    with pytest.raises(ValidationException, match="Buy at least one"):
        await visit_service.buy(async_session, caravan_vault, line["item_name"], 0)
    with pytest.raises(ValidationException, match="left"):
        await visit_service.buy(async_session, caravan_vault, line["item_name"], line["quantity"] + 1)

    caravan_vault.bottle_caps = 0
    async_session.add(caravan_vault)
    await async_session.commit()
    with pytest.raises(InsufficientResourcesException):
        await visit_service.buy(async_session, caravan_vault, line["item_name"], 1)
    await async_session.refresh(caravan_vault)
    assert caravan_vault.bottle_caps == 0

    # Just past departure and before the next arrival: the page has no trader.
    monkeypatch.setattr(visit_service, "utcnow", lambda: visit.window_end + timedelta(minutes=1))
    with pytest.raises(ValidationException, match="not in town"):
        await visit_service.buy(async_session, caravan_vault, line["item_name"], 1)
    assert await visit_service.current_visit(async_session, caravan_vault) is None


async def test_cart_images_read_the_catalogue_row_and_skip_chems(
    async_session: AsyncSession,
) -> None:
    art = "https://example.test/bent-tin-can.png"
    async_session.add(
        Junk(
            name="Bent tin can",
            rarity="common",
            value=1,
            image_url=art,
            junk_type=JunkTypeEnum.STEEL,
            description="Dented beyond use",
        )
    )
    await async_session.commit()

    images = await visit_service._cart_images(
        async_session,
        [
            {"item_name": "Bent tin can", "item_type": "junk"},
            {"item_name": "Stimpak", "item_type": "stimpak"},
        ],
    )

    # A chem has no catalogue row: the cart falls back to its glyph rather than a broken picture.
    assert images == {"Bent tin can": art}


@pytest.mark.usefixtures("default_world_snapshot")
async def test_state_reports_the_trader_and_names_the_next_arrival(
    async_session: AsyncSession, caravan_vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(visit_service, "utcnow", lambda: _in_town_now())

    in_town = await visit_service.state(async_session, caravan_vault)
    assert in_town.status == "in_town"
    assert in_town.merchant is not None
    assert in_town.merchant.id in CARAVAN_ORDER
    assert in_town.stock
    assert all(entry.remaining >= 1 for entry in in_town.stock)
    assert in_town.next_arrival_at > in_town.departure_at

    monkeypatch.setattr(visit_service, "utcnow", lambda: in_town.next_arrival_at - timedelta(minutes=1))
    away = await visit_service.state(async_session, caravan_vault)
    assert (away.status, away.departure_at, away.stock) == ("away", None, [])
    assert away.next_arrival_at == in_town.next_arrival_at


@pytest.mark.usefixtures("default_world_snapshot")
async def test_a_merchant_week_discounts_the_shelf_and_counts_purchases(
    async_session: AsyncSession, caravan_vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(game_config.features, "world_events", True)
    monkeypatch.setattr(visit_service, "utcnow", lambda: _in_town_now())
    # Weapons: every price clears the discount; some 1-2 cap junk rounds back to the same price, so a
    # junk shelf drawn from the random vault id made this test fail about one run in thirty.
    _pin_gear_merchant(monkeypatch, "weapon")
    week = load_world_weeks()["MERCHANT_WEEK"]
    schedule = visit_service.schedule_for(caravan_vault.id, _in_town_now())
    event = _week_row(week, schedule.arrival - timedelta(minutes=1))
    event.status = WorldEventStatus.ACTIVE
    async_session.add(event)
    await async_session.commit()

    visit = await _fresh_visit(async_session, caravan_vault)
    full_price = visit_service._stock_for(caravan_vault.id, schedule)
    assert visit.stock == visit_service._stock_for(caravan_vault.id, schedule, week.caravan_price)
    assert sum(line["unit_price"] for line in visit.stock) < sum(line["unit_price"] for line in full_price)

    await visit_service.buy(async_session, caravan_vault, visit.stock[0]["item_name"], 1)
    assert (await world_event_service.get_state(async_session, caravan_vault.id)).contribution == 1


@pytest.mark.usefixtures("default_world_snapshot")
@pytest.mark.parametrize("week_status", [WorldEventStatus.ACTIVE, WorldEventStatus.COMPLETED])
async def test_a_caravan_keeps_the_price_of_the_week_it_arrived_in(
    async_session: AsyncSession, caravan_vault: Vault, monkeypatch: pytest.MonkeyPatch, week_status
) -> None:
    """Arriving in a Merchant week is what counts, even when the shelf is first read after it rotated out."""
    monkeypatch.setattr(game_config.features, "world_events", True)
    monkeypatch.setattr(visit_service, "utcnow", lambda: _in_town_now())
    _pin_gear_merchant(monkeypatch)
    schedule = visit_service.schedule_for(caravan_vault.id, _in_town_now())
    week = load_world_weeks()["MERCHANT_WEEK"]
    merchant_week = _week_row(week, schedule.arrival - timedelta(days=1))
    merchant_week.status = week_status
    merchant_week.ends_at = schedule.arrival + timedelta(minutes=1)
    async_session.add(merchant_week)
    await async_session.commit()

    visit = await _fresh_visit(async_session, caravan_vault)

    assert visit.stock == visit_service._stock_for(caravan_vault.id, schedule, week.caravan_price)


@pytest.mark.usefixtures("default_world_snapshot")
async def test_merchant_week_purchase_rolls_back_with_its_bounty_on_a_late_failure(
    async_session: AsyncSession, caravan_vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The bounty point rides the purchase's commit: a failure after it leaves no caps, sale or point."""
    monkeypatch.setattr(game_config.features, "world_events", True)
    monkeypatch.setattr(visit_service, "utcnow", lambda: _in_town_now())
    _pin_gear_merchant(monkeypatch)
    event = _week_row(load_world_weeks()["MERCHANT_WEEK"], utcnow() - timedelta(hours=1))
    event.status = WorldEventStatus.ACTIVE
    async_session.add(event)
    await async_session.commit()
    visit = await _fresh_visit(async_session, caravan_vault)
    before, before_sold = caravan_vault.bottle_caps, dict(visit.sold)
    emit = AsyncMock()
    monkeypatch.setattr(visit_service.event_bus, "emit", emit)
    real_commit = async_session.commit

    async def fail_commit() -> None:
        raise RuntimeError("commit failed after the bounty write")

    monkeypatch.setattr(async_session, "commit", fail_commit)
    with pytest.raises(RuntimeError, match="commit failed"):
        await visit_service.buy(async_session, caravan_vault, visit.stock[0]["item_name"], 1)
    monkeypatch.setattr(async_session, "commit", real_commit)
    await async_session.rollback()

    await async_session.refresh(caravan_vault)
    await async_session.refresh(visit)
    await async_session.refresh(event)
    assert (caravan_vault.bottle_caps, visit.sold, event.progress_amount) == (before, before_sold, 0)
    assert (await world_event_service.get_state(async_session, caravan_vault.id)).contribution == 0
    emit.assert_not_awaited()
