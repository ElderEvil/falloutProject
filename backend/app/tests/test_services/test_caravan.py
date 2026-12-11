"""Shopping-trip dispatch and resolution (issue #1493, wave 1).

The economy rule under test: a shopping trip is the safe faucet — no XP, common junk only, roughly half the
material volume of a comparable clear, and one trip per settlement cooldown.
"""

from datetime import datetime, timedelta
from unittest.mock import AsyncMock, patch

import pytest
from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import DwellerLocationRelationEnum, ExplorationPurpose, ExplorationStatus
from app.core.event_bus import GameEvent
from app.core.game_config import game_config
from app.crud import storage as storage_crud
from app.models.dweller import Dweller
from app.models.exploration import Exploration
from app.models.vault import Vault
from app.models.world_location import VaultLocationState, WorldLocation
from app.schemas.dweller import DwellerCreate
from app.services.exploration.caravan_merchants import CARAVAN_ORDER, merchant_for
from app.services.exploration.dispatch_resolution import resolve_dispatch_arrival
from app.services.exploration.rewards_calculator import rewards_calculator
from app.services.exploration.rewards_service import rewards_service
from app.services.exploration_service import exploration_service
from app.services.map import bio_registration, reads
from app.utils.exceptions import ValidationException
from app.utils.place_groups import get_place_group, group_for_place_name, load_chem_band, load_settlement_trade
from app.utils.place_loot import loot_table
from app.utils.static_data import game_data_store
from app.utils.time import utcnow

SHOPPING = game_config.exploration.shopping


def test_dispatch_request_defaults_to_clearing() -> None:
    """A client that does not know about shopping trips keeps sending clears, never an accidental trade."""
    from uuid import uuid4

    from app.schemas.exploration import ExpeditionDispatchRequest

    request = ExpeditionDispatchRequest(dweller_ids=[uuid4()], location_id=uuid4())
    assert request.purpose == ExplorationPurpose.CLEAR
    assert (
        ExpeditionDispatchRequest(dweller_ids=[uuid4()], location_id=uuid4(), purpose="trade").purpose
        == ExplorationPurpose.TRADE
    )


async def _register_place(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, name: str = "Megaton", *, unlock: bool = True
) -> tuple[WorldLocation, VaultLocationState]:
    """Register a map point for the vault, claiming an origin slot the first time (dispatch needs one)."""
    from app.crud.vault_slot import vault_slot

    if await vault_slot.get_by_vault(async_session, vault.id) is None:
        await vault_slot.claim_next(db_session=async_session, vault_id=vault.id)
        await async_session.commit()
    await bio_registration.register_bio_places(async_session, dweller, origin_place=name, visited_places=[])
    result = await async_session.execute(
        select(VaultLocationState)
        .join(WorldLocation, WorldLocation.id == VaultLocationState.location_id)
        .where(VaultLocationState.vault_id == vault.id, WorldLocation.name == name)
    )
    state = result.scalar_one()
    if unlock:
        await crud.world_location.link_dweller(
            async_session, dweller.id, state.location_id, DwellerLocationRelationEnum.VISITED, is_unlocked=True
        )
    location = await crud.world_location.get_registry(async_session, state.location_id)
    return location, state


async def _trade(async_session: AsyncSession, vault: Vault, dweller: Dweller, location: WorldLocation) -> Exploration:
    return await exploration_service.dispatch(
        async_session, vault.id, [dweller.id], location.id, purpose=ExplorationPurpose.TRADE
    )


def _window_for(place: str, merchant_id: str) -> datetime:
    """The most recent visit window whose merchant is ``merchant_id``; rotation is deterministic."""
    rotation = timedelta(hours=game_config.caravan.rotation_hours)
    for step in range(len(CARAVAN_ORDER)):
        window = utcnow() - rotation * step
        if merchant_for(place, window).id == merchant_id:
            return window
    raise AssertionError(f"{merchant_id} never visits {place}")


async def _park_window(
    async_session: AsyncSession, state: VaultLocationState, place: str, merchant_id: str
) -> datetime:
    """Put the place in a past window hosted by ``merchant_id``, so the offer is tradeable now."""
    window = _window_for(place, merchant_id)
    state.shopping_available_at = window
    async_session.add(state)
    await async_session.commit()
    return window


def test_shipment_stays_under_half_of_the_comparable_clear() -> None:
    """The guardrail, as arithmetic: expected units per trip <= 55% of one comparable clear's haul."""
    for entry in load_settlement_trade().values():
        group = get_place_group(group_for_place_name(entry["comparable"]))
        haul = loot_table(group["loot_table"])["items"]
        junk_units = sum(1 for item in haul if item["type"] == "junk")
        expected = sum(entry["band"]) / 2
        assert expected <= 0.55 * junk_units, f"{entry['place']} ships {expected} vs a {junk_units}-unit clear"


@pytest.mark.usefixtures("default_world_snapshot")
async def test_dispatch_trade_charges_one_flat_fee_and_marks_the_run(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    location, _state = await _register_place(async_session, vault, dweller)
    before = vault.bottle_caps

    exploration = await _trade(async_session, vault, dweller, location)

    await async_session.refresh(vault)
    assert exploration.purpose == ExplorationPurpose.TRADE
    assert exploration.clear_tier is None
    assert exploration.target_location_id == location.id
    assert vault.bottle_caps == before - SHOPPING.caps_cost_settlement


@pytest.mark.usefixtures("default_world_snapshot")
async def test_trade_refuses_places_and_states_it_cannot_serve(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    rocket, _rocket_state = await _register_place(async_session, vault, dweller, "Red Rocket")
    with pytest.raises(ValidationException, match="Nothing to trade here"):
        await _trade(async_session, vault, dweller, rocket)

    memorial, _memorial_state = await _register_place(async_session, vault, dweller, "Jefferson Memorial")
    with pytest.raises(ValidationException, match="Nothing to trade here"):
        await _trade(async_session, vault, dweller, memorial)

    hidden, _hidden_state = await _register_place(async_session, vault, dweller, "Arefu", unlock=False)
    with pytest.raises(ValidationException, match="not known to the vault"):
        await _trade(async_session, vault, dweller, hidden)


@pytest.mark.usefixtures("default_world_snapshot")
async def test_trade_refuses_a_settlement_that_is_busy_or_cooling(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, dweller_data: dict
) -> None:
    location, state = await _register_place(async_session, vault, dweller)
    other = await crud.dweller.create(async_session, obj_in=DwellerCreate(**dweller_data, vault_id=vault.id))
    first = await _trade(async_session, vault, dweller, location)
    with pytest.raises(ValidationException, match="already on its way"):
        await _trade(async_session, vault, other, location)

    # A returning party still holds the destination: the unique index covers ACTIVE only.
    first.status = ExplorationStatus.RETURNING
    async_session.add(first)
    await async_session.commit()
    with pytest.raises(ValidationException, match="already on its way"):
        await _trade(async_session, vault, other, location)

    first.status = ExplorationStatus.COMPLETED
    async_session.add(first)
    await async_session.commit()
    state.shopping_available_at = utcnow() + timedelta(hours=1)
    async_session.add(state)
    await async_session.commit()
    with pytest.raises(ValidationException, match="no shopping trip ready yet"):
        await _trade(async_session, vault, other, location)


@pytest.mark.usefixtures("default_world_snapshot")
async def test_trade_refuses_an_unaffordable_fee_without_touching_the_vault(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    location, _state = await _register_place(async_session, vault, dweller)
    vault.bottle_caps = SHOPPING.caps_cost_settlement - 1
    async_session.add(vault)
    await async_session.commit()

    with pytest.raises(ValidationException, match="costs 150 caps"):
        await _trade(async_session, vault, dweller, location)

    await async_session.refresh(vault)
    assert vault.bottle_caps == SHOPPING.caps_cost_settlement - 1
    rows = await async_session.execute(select(Exploration).where(Exploration.vault_id == vault.id))
    assert rows.first() is None


@pytest.mark.usefixtures("default_world_snapshot")
async def test_map_offers_trade_exactly_when_dispatch_accepts(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    """Read/write parity: whatever the map advertises, the service must accept."""
    location, state = await _register_place(async_session, vault, dweller)

    detail = await reads.get_location_detail(async_session, vault, location.id)
    assert detail.action == "trade"
    assert detail.shopping is not None
    assert detail.shopping.refusal_reason is None
    assert detail.shopping.caps_cost == SHOPPING.caps_cost_settlement
    assert detail.shopping.cooldown_total_seconds == SHOPPING.revisit_hours_settlement * 3600
    await _trade(async_session, vault, dweller, location)

    detail = await reads.get_location_detail(async_session, vault, location.id)
    assert detail.action == "none"
    assert detail.shopping is not None
    assert detail.shopping.refusal_reason is not None
    with pytest.raises(ValidationException):
        await _trade(async_session, vault, dweller, location)

    state.shopping_available_at = utcnow() + timedelta(hours=6)
    async_session.add(state)
    await async_session.commit()
    detail = await reads.get_location_detail(async_session, vault, location.id)
    assert detail.action == "none"
    assert detail.shopping.cooldown_remaining_seconds > 0


@pytest.mark.usefixtures("default_world_snapshot")
async def test_resolution_pays_a_common_shipment_and_starts_the_cooldown(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    location, state = await _register_place(async_session, vault, dweller)
    # Junk is Crazy Wolfgang's trade: park the window on his rotation to exercise the material shipment.
    await _park_window(async_session, state, "Megaton", "crazy_wolfgang")
    exploration = await _trade(async_session, vault, dweller, location)

    await resolve_dispatch_arrival(async_session, exploration.id, arrived=True)

    await async_session.refresh(exploration)
    await async_session.refresh(state)
    shipped = exploration.loot_collected
    entry = load_settlement_trade()["megaton"]
    common_steel = [
        item
        for item in game_data_store.junk_items
        if str(item.junk_type).lower() == entry["material"] and str(item.rarity).lower() == "common"
    ]
    assert 1 <= len(shipped) <= 2
    assert shipped[0]["item_name"] in {item.name for item in common_steel}
    assert all(item["item_type"] == "junk" for item in shipped)
    released = state.shopping_available_at - utcnow()
    assert timedelta(hours=23) < released <= timedelta(hours=SHOPPING.revisit_hours_settlement)
    # A shopping trip never touches the clear clock.
    assert state.reclear_available_at is None


@pytest.mark.usefixtures("default_world_snapshot")
async def test_a_return_write_failure_after_arrival_rolls_back_loot_and_cooldown(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Stock, cooldown and return status are one transaction: a late arrival failure leaves no trace."""
    from unittest.mock import AsyncMock

    from app.crud import exploration as crud_exploration
    from app.services.exploration.coordinator import exploration_coordinator
    from app.services.exploration.event_service import event_service
    from app.services.exploration.locking import lock_exploration_with_vault_claim

    location, state = await _register_place(async_session, vault, dweller)
    await _park_window(async_session, state, "Megaton", "crazy_wolfgang")
    exploration = await _trade(async_session, vault, dweller, location)
    loot_before = list(exploration.loot_collected)
    cooldown_before = state.shopping_available_at

    async def fail_after_return_write(
        db_session: AsyncSession, exploration_id, *, recalled: bool = False, arrived: bool = False
    ):
        await lock_exploration_with_vault_claim(db_session, exploration_id)
        await crud_exploration.start_return(db_session, exploration_id=exploration_id, recalled=recalled)
        raise RuntimeError("arrival failed after the return write")

    publish = AsyncMock()
    monkeypatch.setattr(exploration_coordinator, "start_return", fail_after_return_write)
    monkeypatch.setattr(event_service, "publish_sse", publish)

    with pytest.raises(RuntimeError, match="after the return write"):
        await resolve_dispatch_arrival(async_session, exploration.id, arrived=True)
    await async_session.rollback()

    await async_session.refresh(exploration)
    await async_session.refresh(state)
    assert exploration.loot_collected == loot_before
    assert exploration.status != ExplorationStatus.RETURNING
    assert state.shopping_available_at == cooldown_before
    publish.assert_not_awaited()


@pytest.mark.usefixtures("default_world_snapshot")
async def test_resolution_delivers_the_merchant_the_map_advertised(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    """Read/write parity for the visitor itself: one window, one merchant, one cart, one log line."""
    location, state = await _register_place(async_session, vault, dweller)
    window = await _park_window(async_session, state, "Megaton", "crow")
    merchant = merchant_for("Megaton", window)

    detail = await reads.get_location_detail(async_session, vault, location.id)
    assert detail.shopping is not None
    assert (detail.shopping.merchant_id, detail.shopping.merchant_name) == (merchant.id, merchant.name)
    assert detail.shopping.specialty == merchant.specialty
    stock = detail.shopping.stock
    assert stock
    assert stock[0].quantity >= 1

    exploration = await _trade(async_session, vault, dweller, location)
    await resolve_dispatch_arrival(async_session, exploration.id, arrived=True)
    await async_session.refresh(exploration)

    arrivals = [event for event in exploration.events if event["type"] == "dispatch"]
    assert arrivals[-1]["description"].startswith(f"Traded with {merchant.name} at Megaton:")
    assert [item["item_name"] for item in exploration.loot_collected] == [stock[0].item_name] * stock[0].quantity


@pytest.mark.usefixtures("default_world_snapshot")
async def test_a_cooldown_stamped_between_the_pre_check_and_the_fee_still_blocks(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Eligibility is re-checked under the vault lock: the pre-check window is not authoritative."""
    from app.services.world_snapshot_service import world_snapshot_service

    location, state = await _register_place(async_session, vault, dweller)
    before = vault.bottle_caps
    generate = world_snapshot_service.get_or_generate

    async def _stamp_cooldown(*args, **kwargs):
        snapshot = await generate(*args, **kwargs)
        state.shopping_available_at = utcnow() + timedelta(hours=1)
        async_session.add(state)
        await async_session.commit()
        return snapshot

    monkeypatch.setattr(world_snapshot_service, "get_or_generate", _stamp_cooldown)
    with pytest.raises(ValidationException, match="no shopping trip ready yet"):
        await _trade(async_session, vault, dweller, location)

    await async_session.refresh(vault)
    assert vault.bottle_caps == before


@pytest.mark.usefixtures("default_world_snapshot")
async def test_a_departure_that_fails_after_the_debit_leaves_no_trace(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The fee is charged in the departure transaction: a later failure must roll back the whole trip."""
    location, _state = await _register_place(async_session, vault, dweller)
    before = vault.bottle_caps

    async def _explode(*_args, **_kwargs):
        raise RuntimeError("departure failed after the debit")

    monkeypatch.setattr(exploration_service, "_persist_departure_transaction", _explode)
    with pytest.raises(RuntimeError):
        await _trade(async_session, vault, dweller, location)
    await async_session.rollback()

    await async_session.refresh(vault)
    await async_session.refresh(dweller)
    assert vault.bottle_caps == before
    assert dweller.status.value != "exploring"
    rows = await async_session.execute(select(Exploration).where(Exploration.vault_id == vault.id))
    assert rows.first() is None


@pytest.mark.usefixtures("default_world_snapshot")
async def test_trade_run_grants_no_xp(async_session: AsyncSession, vault: Vault, dweller: Dweller) -> None:
    location, _state = await _register_place(async_session, vault, dweller)
    exploration = await _trade(async_session, vault, dweller, location)
    await resolve_dispatch_arrival(async_session, exploration.id, arrived=True)
    await async_session.refresh(exploration)
    exploration.total_distance = 12  # distance XP accrues on the move; the grant point must ignore it

    assert rewards_calculator.calculate_exploration_xp(exploration, dweller) > 0
    assert await rewards_service._grant_member_xp(async_session, exploration, dweller) == 0


async def _medbay(async_session: AsyncSession, vault: Vault, *, capacity: int = 10) -> None:
    """Give the vault a Medbay: the only room the chem ladder reads for stimpak storage."""
    from app.schemas.room import RoomCreate
    from app.tests.factory.rooms import create_rush_room_payload

    await crud.room.create(
        async_session,
        RoomCreate(vault_id=vault.id, **create_rush_room_payload(name="Medbay", capacity=capacity)),
    )


async def _settled_chem_cart(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, *, capacity: int | None, hand: int
):
    """Run one Doc Hoff cart home with ``hand`` stimpaks already carried, and return (rewards, caps after fee)."""
    location, state = await _register_place(async_session, vault, dweller)
    await _park_window(async_session, state, "Megaton", "doc_hoff")
    await storage_crud.storage.create_for_vault(db_session=async_session, vault_id=vault.id)
    if capacity is not None:
        await _medbay(async_session, vault, capacity=capacity)
    # The seeded dweller carries a random supply; the ladder is about room, not luck.
    dweller.stimpack = hand
    async_session.add(dweller)
    await async_session.commit()
    after_fee = vault.bottle_caps - SHOPPING.caps_cost_settlement

    exploration = await _trade(async_session, vault, dweller, location)
    await resolve_dispatch_arrival(async_session, exploration.id, arrived=True)
    await async_session.refresh(exploration)
    exploration.return_completes_at = utcnow() - timedelta(seconds=1)
    async_session.add(exploration)
    await async_session.commit()
    rewards = await exploration_service.finalize_return(async_session, exploration.id)
    await async_session.refresh(exploration)
    await async_session.refresh(dweller)
    await async_session.refresh(vault)
    return exploration, rewards, after_fee


@pytest.mark.parametrize(
    ("capacity", "hand", "outcome"),
    [
        (None, 0, "party"),  # no Medbay: a young vault is Doc Hoff's customer, so the party carries it
        (10, 0, "stock"),  # stock has room: it goes to the shelf and the party keeps only its own
        (None, 15, "sold"),  # hands already full: the surplus is sold for caps instead of vanishing
    ],
)
@pytest.mark.usefixtures("default_world_snapshot")
async def test_a_chem_cart_is_stored_carried_or_sold(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, capacity: int | None, hand: int, outcome: str
) -> None:
    """One ladder for every source of chems: vault stock first, then the party, then the buyer in the wastes."""
    exploration, rewards, after_fee = await _settled_chem_cart(
        async_session, vault, dweller, capacity=capacity, hand=hand
    )
    haul = rewards.stimpaks
    assert haul >= load_chem_band()[0], "the cart must be a real supply, not a rounding error"
    storage = await storage_crud.get_storage_by_vault(async_session, vault.id)
    assert storage is not None
    notes = [event["description"] for event in exploration.events]

    if outcome == "stock":
        assert storage.stimpack == haul
        assert dweller.stimpack == hand
        assert vault.bottle_caps == after_fee
        assert not any("No vault room" in note for note in notes), "no surplus, so no surplus line"
        return
    assert storage.stimpack == 0, "a cap of zero stores nothing"
    if outcome == "party":
        assert dweller.stimpack == min(15, hand + haul)
        assert any(f"{haul} carried home" in note for note in notes)
        assert vault.bottle_caps == after_fee
    else:
        assert dweller.stimpack == hand
        assert any(f"{haul} sold for {haul * SHOPPING.chem_buyback_value} caps" in note for note in notes)
        assert vault.bottle_caps == after_fee + haul * SHOPPING.chem_buyback_value


@pytest.mark.usefixtures("default_world_snapshot")
async def test_sold_surplus_reaches_the_reported_totals(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    """The wallet, the journey log, and the reward payload must agree, or the modal shows 0 caps for a paid run."""
    exploration, rewards, after_fee = await _settled_chem_cart(
        async_session, vault, dweller, capacity=None, hand=15
    )
    sold = rewards.stimpaks * SHOPPING.chem_buyback_value

    assert sold > 0, "this case must actually sell something"
    assert rewards.caps == sold
    assert rewards.caps_credited == sold
    assert vault.bottle_caps == after_fee + sold


@pytest.mark.usefixtures("default_world_snapshot")
async def test_carried_chems_count_for_collection_objectives(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    """A vault with no Medbay collects chems on the party, so the objective must see them (unlike sold units)."""
    with patch("app.core.event_bus.event_bus.emit", new_callable=AsyncMock) as emit:
        _exploration, rewards, _after_fee = await _settled_chem_cart(
            async_session, vault, dweller, capacity=None, hand=0
        )
    haul = rewards.stimpaks
    collected = {
        payload.get("item_type"): payload.get("amount")
        for event, _vault_id, payload in (call.args for call in emit.call_args_list)
        if event == GameEvent.ITEM_COLLECTED
    }

    assert collected.get("stimpak") == haul
    assert collected.get("radaway", 0) + collected.get("stimpak", 0) == haul, "nothing double-counted"


@pytest.mark.usefixtures("default_world_snapshot")
async def test_a_failed_commit_after_surplus_settlement_leaves_the_vault_untouched(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    """Stored, carried, and sold settle together: a late failure must undo all three and deliver no success."""
    location, state = await _register_place(async_session, vault, dweller)
    await _park_window(async_session, state, "Megaton", "doc_hoff")
    await storage_crud.storage.create_for_vault(db_session=async_session, vault_id=vault.id)
    dweller.stimpack = 15
    async_session.add(dweller)
    await async_session.commit()
    after_fee = vault.bottle_caps - SHOPPING.caps_cost_settlement
    exploration = await _trade(async_session, vault, dweller, location)
    await resolve_dispatch_arrival(async_session, exploration.id, arrived=True)
    await async_session.refresh(exploration)
    exploration.return_completes_at = utcnow() - timedelta(seconds=1)
    async_session.add(exploration)
    await async_session.commit()

    with patch("app.core.event_bus.event_bus.emit", new_callable=AsyncMock) as emit:
        with patch.object(async_session, "commit", new=AsyncMock(side_effect=RuntimeError("commit failed"))):
            with pytest.raises(RuntimeError, match="commit failed"):
                await exploration_service.finalize_return(async_session, exploration.id)
    assert not emit.await_count, "a success event was delivered before the settle landed"

    await async_session.rollback()
    await async_session.refresh(vault)
    await async_session.refresh(dweller)
    storage = await storage_crud.get_storage_by_vault(async_session, vault.id)
    assert (vault.bottle_caps, dweller.stimpack, storage.stimpack if storage else None) == (after_fee, 15, 0)


@pytest.mark.usefixtures("default_world_snapshot")
async def test_a_rejected_finalization_does_not_settle_the_sale_twice(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    """A second finalize is rejected, and the first sale stays a single credit."""
    exploration, rewards, after_fee = await _settled_chem_cart(
        async_session, vault, dweller, capacity=None, hand=15
    )
    sold = rewards.stimpaks * SHOPPING.chem_buyback_value

    with pytest.raises(ValidationException):
        await exploration_service.finalize_return(async_session, exploration.id)

    await async_session.refresh(vault)
    assert vault.bottle_caps == after_fee + sold
