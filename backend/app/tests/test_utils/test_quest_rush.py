from datetime import UTC, datetime, timedelta

from app.core.game_config import NukaRushConfig
from app.schemas.quest import infer_item_type
from app.seeding.load_quests import load_all_quest_chain_files
from app.utils.quest_duration import duration_range_midpoint
from app.utils.quest_rush import remaining_rush_minutes, rush_price_bottles
from app.utils.storage_policy import is_nuka_cola_consumable

NOW = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)

# Catalog quests whose Nuka-Cola payout equals or exceeds their own rush price at the shipped
# defaults. Thirteen pay exactly the price (a free rush); seven profit. This is a ratchet: entries
# leave only by retuning the price or cutting the payout, and a new entry fails the guard.
NUKA_SELF_FUNDING_QUESTS: dict[str, tuple[int, int]] = {
    "Choo-Choo!": (3, 3),
    "The Abyss": (3, 3),
    "Queen of the Deathclaws!": (3, 3),
    "Aim for the Head!": (3, 3),
    "Toy Soldiers": (3, 3),
    "The Final Push": (3, 3),
    "Dogs of War": (3, 3),
    "Our Cups Runneth Over... WITH FAILURE": (3, 3),
    "Friendly Settlement!": (3, 3),
    "Spelun-King Training": (3, 3),
    "Wonders of Science": (4, 3),
    "Game Show Gauntlet": (4, 4),
    "Vault-Tec Experiment Review": (4, 4),
    "Nuka-Cola Quantum Run": (4, 3),
    "Who's Carving the Turkey?": (5, 4),
    "The Case of the Quantum Creeper": (5, 3),
    "Vaultopolis Awaits!": (5, 3),
    "Headhunting": (6, 4),
    "Getting Started": (15, 1),
}


def _config(**overrides) -> NukaRushConfig:
    return NukaRushConfig(**({"minutes_per_bottle": 20, "min_bottles": 1, "max_bottles": 4} | overrides))


def test_price_is_one_bottle_per_twenty_minutes_inside_the_band() -> None:
    config = _config()
    assert [(minutes, rush_price_bottles(minutes, config)) for minutes in (0, 1, 20, 21, 40, 41, 60, 61, 80)] == [
        (0, 1),
        (1, 1),
        (20, 1),
        (21, 2),
        (40, 2),
        (41, 3),
        (60, 3),
        (61, 4),
        (80, 4),
    ]


def test_price_is_capped_at_max_bottles() -> None:
    assert rush_price_bottles(81, _config()) == 4
    assert rush_price_bottles(240, _config()) == 4
    assert rush_price_bottles(10_000, _config()) == 4


def test_price_reads_the_configured_band() -> None:
    config = _config(minutes_per_bottle=15, min_bottles=2, max_bottles=6)
    assert rush_price_bottles(0, config) == 2
    assert rush_price_bottles(20, config) == 2
    assert rush_price_bottles(31, config) == 3
    assert rush_price_bottles(60, config) == 4
    assert rush_price_bottles(240, config) == 6


def test_remaining_minutes_price_the_questing_leg() -> None:
    assert (
        remaining_rush_minutes(
            now=NOW,
            started_at=NOW - timedelta(minutes=15),
            duration_minutes=60,
            return_completes_at=None,
        )
        == 45
    )


def test_remaining_minutes_price_the_return_leg_once_travelling() -> None:
    """A returning party is priced on the trip home, never on the leg already served."""
    assert (
        remaining_rush_minutes(
            now=NOW,
            started_at=NOW - timedelta(minutes=200),
            duration_minutes=240,
            return_completes_at=NOW + timedelta(minutes=20, seconds=30),
        )
        == 21
    )


def test_remaining_minutes_are_zero_for_an_unstarted_or_due_party() -> None:
    assert remaining_rush_minutes(now=NOW, started_at=None, duration_minutes=60, return_completes_at=None) == 0
    assert (
        remaining_rush_minutes(
            now=NOW,
            started_at=NOW - timedelta(minutes=90),
            duration_minutes=60,
            return_completes_at=None,
        )
        == 0
    )


def _nuka_payout(quest) -> int:
    """Bottles a catalog quest grants, counted with the same policy the storage ledger uses."""
    payout = 0
    for reward in quest.quest_rewards or []:
        if reward.reward_type.lower() != "item":
            continue
        name = reward.reward_data.get("item_name") or reward.reward_data.get("name")
        if not name and reward.item_data is not None:
            name = reward.item_data.name
        if not name:
            continue
        item_type = (reward.item_data.item_type if reward.item_data is not None else None) or infer_item_type(
            name, reward.item_data
        )
        if is_nuka_cola_consumable(item_type, name):
            payout += int(reward.reward_data.get("quantity", reward.reward_data.get("amount", 1)))
    return payout


def test_no_catalog_quest_funds_its_own_rush() -> None:
    """A Nuka-Cola payout must not buy back the rush that skips the quest paying it."""
    config = NukaRushConfig()
    self_funding = {}
    for chain in load_all_quest_chain_files():
        for quest in chain.quests:
            payout = _nuka_payout(quest)
            if not payout:
                continue
            price = rush_price_bottles(duration_range_midpoint(quest.duration_range), config)
            if payout >= price:
                self_funding[quest.quest_name] = (payout, price)

    assert self_funding == NUKA_SELF_FUNDING_QUESTS
