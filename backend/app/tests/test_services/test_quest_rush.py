from datetime import timedelta
from uuid import UUID, uuid4

import pytest
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import DwellerStatusEnum, ItemTypeEnum, RarityEnum, RequirementType
from app.core.game_config import game_config
from app.crud.storage import storage as storage_crud
from app.models.dweller import Dweller
from app.models.item import Item
from app.models.quest_requirement import QuestRequirement
from app.models.room import Room
from app.models.vault_quest import VaultQuestCompletionLink
from app.schemas.quest import QuestCreate
from app.services.progression.quests.service import quest_service
from app.services.team_service import team_service
from app.tests.factory.dwellers import create_fake_adult_dweller
from app.tests.factory.rooms import create_overseers_office
from app.utils.exceptions import (
    FeatureDisabledException,
    InsufficientResourcesException,
    QuestRushPriceChangedException,
    ResourceConflictException,
    ResourceNotFoundException,
    ValidationException,
)
from app.utils.time import utcnow

SPECIAL = ("strength", "perception", "endurance", "charisma", "intelligence", "agility", "luck")


def _quest_in(**overrides) -> QuestCreate:
    base = {
        "title": "Rushed Quest",
        "short_description": "Buy the way home",
        "long_description": "A quest the player can finish with stored Nuka-Cola.",
        "requirements": "One dweller",
        "rewards": "50 caps",
        "duration_minutes": 60,
    }
    return QuestCreate(**(base | overrides))


async def _started_quest(async_session: AsyncSession, vault, *, duration_minutes: int = 60, special: int | None = None):
    """A started timed quest with one questing adult dweller and a vault storage row.

    Returns ids: a rush rejection rolls the session back and expires every ORM instance,
    so tests re-read through the session by id instead of touching fixture objects.
    """
    combat = {"quest_category": "combat"} if special is not None else {}
    quest = await crud.quest_crud.create(async_session, obj_in=_quest_in(duration_minutes=duration_minutes, **combat))
    if special is not None:
        async_session.add(
            QuestRequirement(
                quest_id=quest.id,
                requirement_type=RequirementType.LEVEL,
                requirement_data={"level": 1, "count": 1},
                is_mandatory=True,
            )
        )
    await crud.quest_crud.assign_to_vault(async_session, quest.id, vault.id, is_visible=True)
    dweller_data = create_fake_adult_dweller()
    if special is not None:
        dweller_data |= dict.fromkeys(SPECIAL, special) | {
            "level": 1,
            "health": 100,
            "max_health": 100,
            "radiation": 0,
        }
    dweller = Dweller(**dweller_data, vault_id=vault.id)
    async_session.add_all([Room(**create_overseers_office(), vault_id=vault.id), dweller])
    await async_session.commit()
    await storage_crud.create_for_vault(db_session=async_session, vault_id=vault.id)
    await team_service.assign_quest_team(async_session, quest.id, vault.id, [dweller.id])
    await quest_service.start_quest(async_session, quest.id, vault.id)
    return quest.id, dweller.id


async def _add_bottles(async_session: AsyncSession, vault_id: UUID, count: int) -> None:
    storage_obj = await storage_crud.get_by_vault(async_session, vault_id)
    async_session.add_all(
        [
            Item(
                name="Nuka-Cola",
                item_type=ItemTypeEnum.CONSUMABLE,
                rarity=RarityEnum.COMMON,
                storage_id=storage_obj.id,
            )
            for _ in range(count)
        ]
    )
    await async_session.commit()


async def _stored_items(async_session: AsyncSession, vault_id: UUID) -> list[Item]:
    storage_obj = await storage_crud.get_by_vault(async_session, vault_id)
    return list((await storage_crud.get_all_items(async_session, storage_obj.id))["items"])


async def _link(async_session: AsyncSession, quest_id: UUID, vault_id: UUID) -> VaultQuestCompletionLink:
    link = await crud.quest_crud.get_link(async_session, quest_id=quest_id, vault_id=vault_id)
    assert link is not None
    return link


async def _expire(async_session: AsyncSession, quest_id: UUID, vault_id: UUID, *, duration_minutes: int) -> None:
    link = await _link(async_session, quest_id, vault_id)
    link.started_at = utcnow() - timedelta(minutes=duration_minutes + 1)
    link.duration_minutes = duration_minutes
    await async_session.commit()


@pytest.mark.parametrize(("duration", "spent"), [(20, 1), (60, 3), (240, 4)])
async def test_rush_charges_the_priced_bottles_and_makes_the_quest_claimable(
    async_session: AsyncSession, vault, duration: int, spent: int
) -> None:
    vault_id = vault.id
    quest_id, dweller_id = await _started_quest(async_session, vault, duration_minutes=duration)
    await _add_bottles(async_session, vault_id, 5)

    read, bottles_spent, bottles_remaining = await quest_service.rush_quest(async_session, vault_id, quest_id)

    assert (bottles_spent, bottles_remaining) == (spent, 5 - spent)
    assert read.is_reward_ready is True
    link = await _link(async_session, quest_id, vault_id)
    dweller = await crud.dweller.get(async_session, dweller_id)
    assert (link.is_reward_ready, link.return_completes_at is not None) == (True, True)
    assert (dweller.status, len(await _stored_items(async_session, vault_id))) == (
        DwellerStatusEnum.IDLE,
        5 - spent,
    )


async def test_insufficient_bottles_leave_the_quest_and_inventory_untouched(async_session: AsyncSession, vault) -> None:
    vault_id = vault.id
    quest_id, dweller_id = await _started_quest(async_session, vault, duration_minutes=240)
    await _add_bottles(async_session, vault_id, 2)

    with pytest.raises(InsufficientResourcesException, match="Nuka-Cola"):
        await quest_service.rush_quest(async_session, vault_id, quest_id)

    link = await _link(async_session, quest_id, vault_id)
    dweller = await crud.dweller.get(async_session, dweller_id)
    assert (link.is_reward_ready, link.return_completes_at, dweller.status) == (
        False,
        None,
        DwellerStatusEnum.QUESTING,
    )
    assert len(await _stored_items(async_session, vault_id)) == 2


async def test_a_second_rush_conflicts_without_charging_again(async_session: AsyncSession, vault) -> None:
    vault_id = vault.id
    quest_id, _dweller_id = await _started_quest(async_session, vault)
    await _add_bottles(async_session, vault_id, 4)
    await quest_service.rush_quest(async_session, vault_id, quest_id)

    with pytest.raises(ResourceConflictException, match="already home"):
        await quest_service.rush_quest(async_session, vault_id, quest_id)

    assert len(await _stored_items(async_session, vault_id)) == 1


async def test_rush_only_consumes_nuka_cola_consumables(async_session: AsyncSession, vault) -> None:
    vault_id = vault.id
    quest_id, _dweller_id = await _started_quest(async_session, vault, duration_minutes=20)
    storage_obj = await storage_crud.get_by_vault(async_session, vault_id)
    async_session.add_all(
        [
            Item(
                name=name,
                item_type=item_type,
                rarity=RarityEnum.COMMON,
                storage_id=storage_obj.id,
            )
            for name, item_type in (
                ("nuka-cola quantum", ItemTypeEnum.CONSUMABLE),
                ("Nuka-Cherry", ItemTypeEnum.CONSUMABLE),
                ("Stimpak", ItemTypeEnum.CONSUMABLE),
            )
        ]
    )
    await async_session.commit()

    _read, bottles_spent, bottles_remaining = await quest_service.rush_quest(async_session, vault_id, quest_id)

    # The space-free predicate decides: both name variants are bottles, the stimpak is not.
    remaining = [item.name for item in await _stored_items(async_session, vault_id)]
    assert (bottles_spent, bottles_remaining) == (1, 1)
    assert "Stimpak" in remaining
    assert len([name for name in remaining if "nuka" in name.lower()]) == 1


async def test_an_already_claimable_quest_is_not_charged(async_session: AsyncSession, vault) -> None:
    vault_id = vault.id
    quest_id, _dweller_id = await _started_quest(async_session, vault)
    await _expire(async_session, quest_id, vault_id, duration_minutes=60)
    await quest_service.start_quest_return(async_session, quest_id, vault_id)
    link = await _link(async_session, quest_id, vault_id)
    link.return_completes_at = utcnow() - timedelta(seconds=1)
    await async_session.commit()
    await quest_service.mark_quest_ready_to_claim(async_session, quest_id, vault_id)
    await _add_bottles(async_session, vault_id, 4)

    with pytest.raises(ResourceConflictException, match="already home"):
        await quest_service.rush_quest(async_session, vault_id, quest_id)

    assert len(await _stored_items(async_session, vault_id)) == 4


async def test_rush_still_applies_the_encounter_snapshot_damage(async_session: AsyncSession, vault) -> None:
    vault_id = vault.id
    # SPECIAL 2 keeps the party (1.6 * 2 + 2 = 5.2) inside the costly band now that fists count.
    quest_id, dweller_id = await _started_quest(async_session, vault, special=2, duration_minutes=60)
    link = await _link(async_session, quest_id, vault_id)
    assert link.encounter_snapshot is not None
    assert link.encounter_snapshot["band"] == "costly"
    await _add_bottles(async_session, vault_id, 4)

    read, bottles_spent, _remaining = await quest_service.rush_quest(async_session, vault_id, quest_id)

    dweller = await crud.dweller.get(async_session, dweller_id)
    link = await _link(async_session, quest_id, vault_id)
    # The band resolved on the real completion path: damage applied, party released, quest retryable.
    assert (dweller.health, dweller.status) == (75, DwellerStatusEnum.IDLE)
    assert (read.is_reward_ready, link.is_reward_ready, link.started_at) == (False, False, None)
    assert bottles_spent == 3


async def test_return_leg_rush_prices_the_remaining_trip_home(async_session: AsyncSession, vault) -> None:
    vault_id = vault.id
    quest_id, _dweller_id = await _started_quest(async_session, vault, duration_minutes=240)
    await _expire(async_session, quest_id, vault_id, duration_minutes=240)
    await quest_service.start_quest_return(async_session, quest_id, vault_id)
    link = await _link(async_session, quest_id, vault_id)
    link.return_completes_at = utcnow() + timedelta(minutes=20)
    await async_session.commit()
    await _add_bottles(async_session, vault_id, 4)

    _read, bottles_spent, bottles_remaining = await quest_service.rush_quest(async_session, vault_id, quest_id)

    # The questing leg of this 240-minute quest would cost the 4-bottle ceiling; 20 minutes home costs one.
    assert (bottles_spent, bottles_remaining) == (1, 3)
    link = await _link(async_session, quest_id, vault_id)
    assert link.is_reward_ready is True


async def test_rush_requires_a_started_quest(async_session: AsyncSession, vault) -> None:
    vault_id = vault.id
    quest = await crud.quest_crud.create(async_session, obj_in=_quest_in())
    await crud.quest_crud.assign_to_vault(async_session, quest.id, vault.id, is_visible=True)
    await storage_crud.create_for_vault(db_session=async_session, vault_id=vault_id)
    await _add_bottles(async_session, vault_id, 4)

    with pytest.raises(ValidationException, match="not in progress"):
        await quest_service.rush_quest(async_session, vault_id, quest.id)

    assert len(await _stored_items(async_session, vault_id)) == 4


async def test_rush_is_refused_when_the_switch_is_off(
    async_session: AsyncSession, vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    vault_id = vault.id
    quest_id, _dweller_id = await _started_quest(async_session, vault)
    await _add_bottles(async_session, vault_id, 4)
    monkeypatch.setattr(game_config.nuka_rush, "enabled", False)

    with pytest.raises(FeatureDisabledException):
        await quest_service.rush_quest(async_session, vault_id, quest_id)

    assert len(await _stored_items(async_session, vault_id)) == 4


async def test_another_vault_cannot_rush_this_quest(async_session: AsyncSession, vault) -> None:
    vault_id = vault.id
    quest_id, _dweller_id = await _started_quest(async_session, vault)
    await _add_bottles(async_session, vault_id, 4)

    with pytest.raises(ResourceNotFoundException):
        await quest_service.rush_quest(async_session, uuid4(), quest_id)

    assert len(await _stored_items(async_session, vault_id)) == 4


async def test_transitions_still_commit_by_default(
    async_session: AsyncSession, vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Existing callers pass no flags: both transitions keep owning their commit."""
    vault_id = vault.id
    quest_id, _dweller_id = await _started_quest(async_session, vault)
    await _expire(async_session, quest_id, vault_id, duration_minutes=60)
    commits: list[None] = []
    real_commit = AsyncSession.commit

    async def counting_commit(self) -> None:
        commits.append(None)
        await real_commit(self)

    monkeypatch.setattr(AsyncSession, "commit", counting_commit)

    await quest_service.start_quest_return(async_session, quest_id, vault_id)
    assert commits

    link = await _link(async_session, quest_id, vault_id)
    link.return_completes_at = utcnow() - timedelta(seconds=1)
    await real_commit(async_session)
    commits.clear()

    await quest_service.mark_quest_ready_to_claim(async_session, quest_id, vault_id)
    assert commits
    assert (await _link(async_session, quest_id, vault_id)).is_reward_ready is True


async def test_commit_false_stages_for_the_caller(
    async_session: AsyncSession, vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    vault_id = vault.id
    quest_id, _dweller_id = await _started_quest(async_session, vault)
    commits: list[None] = []
    real_commit = AsyncSession.commit

    async def counting_commit(self) -> None:
        commits.append(None)
        await real_commit(self)

    monkeypatch.setattr(AsyncSession, "commit", counting_commit)

    await quest_service.start_quest_return(async_session, quest_id, vault_id, commit=False, allow_early=True)
    await quest_service.mark_quest_ready_to_claim(async_session, quest_id, vault_id, commit=False, allow_early=True)

    assert commits == []
    link = await crud.quest_crud.get_link_for_update(async_session, quest_id=quest_id, vault_id=vault_id)
    assert link is not None
    assert (link.return_completes_at is not None, link.is_reward_ready) == (True, True)


async def test_the_read_quote_is_exactly_what_the_rush_charges(
    async_session: AsyncSession, vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    """One owner for the price: the number the read advertises is the number the rush takes."""
    vault_id = vault.id
    quest_id, _dweller_id = await _started_quest(async_session, vault, duration_minutes=60)
    await _add_bottles(async_session, vault_id, 5)
    frozen = utcnow()
    monkeypatch.setattr("app.services.progression.quests.service.utcnow", lambda: frozen)
    monkeypatch.setattr("app.crud.quest.utcnow", lambda: frozen)
    link = await _link(async_session, quest_id, vault_id)
    link.started_at = frozen - timedelta(minutes=25)
    await async_session.commit()

    read = await crud.quest_crud.get_read_for_vault(async_session, quest_id=quest_id, vault_id=vault_id)
    assert read is not None
    # 35 minutes left at one bottle per 20 rounds up to 2.
    assert read.rush_price_bottles == 2

    _rushed, bottles_spent, bottles_remaining = await quest_service.rush_quest(async_session, vault_id, quest_id)

    # Same instant, same inputs: the quote and the receipt are the same number.
    assert read.rush_price_bottles == bottles_spent
    assert bottles_remaining == 3


async def test_the_read_quote_prices_the_return_leg_the_same_way(
    async_session: AsyncSession, vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Travelling home, the quote is the trip left — not the expedition the party already served."""
    vault_id = vault.id
    quest_id, _dweller_id = await _started_quest(async_session, vault, duration_minutes=240)
    await _add_bottles(async_session, vault_id, 5)
    frozen = utcnow()
    monkeypatch.setattr("app.services.progression.quests.service.utcnow", lambda: frozen)
    monkeypatch.setattr("app.crud.quest.utcnow", lambda: frozen)
    link = await _link(async_session, quest_id, vault_id)
    link.started_at = frozen - timedelta(minutes=250)
    link.return_started_at = frozen - timedelta(minutes=10)
    link.return_completes_at = frozen + timedelta(minutes=10)
    await async_session.commit()

    read = await crud.quest_crud.get_read_for_vault(async_session, quest_id=quest_id, vault_id=vault_id)
    assert read is not None
    # 10 minutes home costs one bottle; the 240-minute questing leg would have cost the ceiling.
    assert read.rush_price_bottles == 1

    _rushed, bottles_spent, bottles_remaining = await quest_service.rush_quest(async_session, vault_id, quest_id)

    assert read.rush_price_bottles == bottles_spent
    assert bottles_remaining == 4


async def _quote(async_session: AsyncSession, quest_id: UUID, vault_id: UUID) -> int | None:
    """The number the player would see on the rush button right now."""
    read = await crud.quest_crud.get_read_for_vault(async_session, quest_id=quest_id, vault_id=vault_id)
    assert read is not None
    return read.rush_price_bottles


async def _flip_to_the_trip_home(
    async_session: AsyncSession, quest_id: UUID, vault_id: UUID, *, now, minutes_home: int
) -> None:
    """Play the worker: the expedition is over and the party is on its way home."""
    link = await _link(async_session, quest_id, vault_id)
    link.started_at = now - timedelta(minutes=61)
    link.return_started_at = now - timedelta(minutes=5)
    link.return_completes_at = now + timedelta(minutes=minutes_home)
    await async_session.commit()


async def test_a_stale_quote_is_refused_before_a_single_bottle_is_taken(
    async_session: AsyncSession, vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The dialog's quote becomes stale when the party flips legs; the guard refuses, not reprices."""
    vault_id = vault.id
    quest_id, dweller_id = await _started_quest(async_session, vault, duration_minutes=60)
    await _add_bottles(async_session, vault_id, 5)
    frozen = utcnow()
    monkeypatch.setattr("app.services.progression.quests.service.utcnow", lambda: frozen)
    monkeypatch.setattr("app.crud.quest.utcnow", lambda: frozen)
    link = await _link(async_session, quest_id, vault_id)
    link.started_at = frozen - timedelta(minutes=59)
    await async_session.commit()

    quote = await _quote(async_session, quest_id, vault_id)
    assert quote == 1  # one minute of expedition left

    await _flip_to_the_trip_home(async_session, quest_id, vault_id, now=frozen, minutes_home=25)

    with pytest.raises(QuestRushPriceChangedException) as caught:
        await quest_service.rush_quest(async_session, vault_id, quest_id, expected_price=quote)

    assert caught.value.status_code == 409
    assert caught.value.detail == {"code": "price_changed", "expected": 1, "actual": 2}
    link = await _link(async_session, quest_id, vault_id)
    dweller = await crud.dweller.get(async_session, dweller_id)
    # Nothing was charged and the party stayed on the leg the worker put it on.
    assert (link.is_reward_ready, link.return_completes_at is not None) == (False, True)
    assert dweller.status == DwellerStatusEnum.QUESTING
    assert len(await _stored_items(async_session, vault_id)) == 5


async def test_a_confirmed_quote_spends_exactly_that_many_bottles(
    async_session: AsyncSession, vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A guard that matches the live price changes nothing about the charge."""
    vault_id = vault.id
    quest_id, _dweller_id = await _started_quest(async_session, vault, duration_minutes=60)
    await _add_bottles(async_session, vault_id, 5)
    frozen = utcnow()
    monkeypatch.setattr("app.services.progression.quests.service.utcnow", lambda: frozen)
    await _flip_to_the_trip_home(async_session, quest_id, vault_id, now=frozen, minutes_home=25)

    _read, bottles_spent, bottles_remaining = await quest_service.rush_quest(
        async_session, vault_id, quest_id, expected_price=2
    )

    assert (bottles_spent, bottles_remaining) == (2, 3)
    assert (await _link(async_session, quest_id, vault_id)).is_reward_ready is True


async def test_a_late_failure_restores_the_bottles_and_the_party(
    async_session: AsyncSession, vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Bottles are taken before the transitions; a failure after that must undo the charge."""
    vault_id = vault.id
    quest_id, dweller_id = await _started_quest(async_session, vault, duration_minutes=60)
    await _add_bottles(async_session, vault_id, 5)
    before = await _link(async_session, quest_id, vault_id)
    started_at, duration_minutes = before.started_at, before.duration_minutes
    announcements: list[str] = []

    async def fail_after_the_charge(*_args, **_kwargs):
        raise RuntimeError("late failure after the bottles were taken")

    async def record_arrival(*_args, **_kwargs) -> None:
        announcements.append("arrival")

    monkeypatch.setattr(quest_service, "mark_quest_ready_to_claim", fail_after_the_charge)
    monkeypatch.setattr(quest_service, "_announce_arrival_outcome", record_arrival)

    with pytest.raises(RuntimeError, match="late failure"):
        await quest_service.rush_quest(async_session, vault_id, quest_id)

    link = await _link(async_session, quest_id, vault_id)
    dweller = await crud.dweller.get(async_session, dweller_id)
    # Same leg, same remaining time, still questing: the rollback undid the staged return.
    assert (link.started_at, link.duration_minutes) == (started_at, duration_minutes)
    assert (link.return_started_at, link.return_completes_at, link.is_reward_ready) == (None, None, False)
    assert (dweller.status, len(await _stored_items(async_session, vault_id))) == (DwellerStatusEnum.QUESTING, 5)
    assert announcements == []
