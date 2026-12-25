"""Real item sales, rejections and transaction boundaries."""

from uuid import uuid4

import pytest
from sqlalchemy import event, update
from sqlalchemy.exc import SQLAlchemyError
from sqlmodel import col

from app import crud
from app.core.enums import DwellerStatusEnum, RarityEnum
from app.core.event_bus import GameEvent, event_bus
from app.models.dweller import Dweller
from app.models.junk import Junk
from app.models.outfit import Outfit
from app.models.weapon import Weapon
from app.services.item_service import item_service
from app.tests.test_services._transaction_helpers import count_rows, counting_commit, fail_sql
from app.utils.exceptions import ResourceConflictException, ResourceNotFoundException
from app.utils.item_factory import build_outfit, build_weapon


@pytest.fixture
def deliveries(async_session):
    commits = counting_commit(async_session)
    events = []

    async def receive(kind, vault_id, data):
        events.append((kind, vault_id, data, len(commits)))

    kinds = (GameEvent.RESOURCE_COLLECTED, GameEvent.ITEM_SCRAPPED, GameEvent.ITEM_EQUIPPED)
    for kind in kinds:
        event_bus.subscribe(kind, receive)
    try:
        yield commits, events
    finally:
        for kind in kinds:
            event_bus.unsubscribe(kind, receive)


@pytest.fixture
async def stored_weapon(async_session, vault):
    storage = await crud.vault.create_storage(db_session=async_session, vault_id=vault.id)
    weapon = build_weapon({"name": "Test pistol", "value": 75}, RarityEnum.COMMON, storage.id)
    async_session.add(weapon)
    await async_session.commit()
    return weapon


async def test_sell_item_not_found(async_session) -> None:
    with pytest.raises(ResourceNotFoundException, match="Weapon"):
        await item_service.sell_item(async_session, item_id=uuid4(), model=Weapon)


async def test_sell_no_vault_raises(async_session) -> None:
    item = build_weapon({"name": "Orphan"}, RarityEnum.COMMON)
    async_session.add(item)
    await async_session.commit()
    with pytest.raises(ResourceNotFoundException, match="Vault"):
        await item_service.sell_item(async_session, item_id=item.id, model=Weapon)


@pytest.mark.parametrize("action", ["sell", "scrap"])
@pytest.mark.parametrize(("model", "builder"), [(Outfit, build_outfit), (Weapon, build_weapon)])
async def test_equipped_item_rejected(async_session, vault, dweller, deliveries, action, model, builder) -> None:
    item = builder({"name": "Equipped item", "value": 75}, RarityEnum.COMMON)
    item.dweller_id = dweller.id
    async_session.add(item)
    await async_session.commit()
    commits, events = deliveries
    commits.clear()
    caps = vault.bottle_caps
    junk = await count_rows(async_session, Junk)
    operation = item_service.sell_item if action == "sell" else item_service.scrap_item
    with pytest.raises(ResourceConflictException, match="equipped"):
        await operation(async_session, item_id=item.id, model=model)
    assert not commits
    assert not events
    await async_session.refresh(item)
    await async_session.refresh(vault)
    assert item.dweller_id == dweller.id
    assert vault.bottle_caps == caps
    assert await count_rows(async_session, Junk) == junk


@pytest.mark.parametrize(("balance", "credit"), [(1000, 75), (999_990, 9)])
async def test_sell_credits_once_then_emits(async_session, vault, stored_weapon, deliveries, balance, credit) -> None:
    vault.bottle_caps = balance
    await async_session.commit()
    commits, events = deliveries
    commits.clear()
    item_id = stored_weapon.id
    await item_service.sell_item(async_session, item_id=item_id, model=Weapon)
    assert len(commits) == 1
    assert events == [(GameEvent.RESOURCE_COLLECTED, vault.id, {"resource_type": "caps", "amount": credit}, 1)]
    await async_session.refresh(vault)
    assert vault.bottle_caps == balance + credit
    assert await crud.weapon.get_or_none(async_session, item_id) is None


async def test_sell_rollback_on_sqlalchemy_error(async_session, vault, stored_weapon, deliveries) -> None:
    caps, storage_id = vault.bottle_caps, stored_weapon.storage_id
    commits, events = deliveries

    def fail_delete(statement):
        if statement.lower().startswith("delete from weapon"):
            raise SQLAlchemyError("late sale failure")
        return False

    with pytest.raises(SQLAlchemyError, match="late sale failure"):
        async with fail_sql(async_session, fail_delete, "unexpected delete"):
            await item_service.sell_item(async_session, item_id=stored_weapon.id, model=Weapon)
    assert len(commits) == 1  # The flush fails inside the attempted commit.
    assert not events
    await async_session.refresh(vault)
    await async_session.refresh(stored_weapon)
    assert vault.bottle_caps == caps
    assert stored_weapon.storage_id == storage_id


async def test_equip_rechecks_wearer_after_access_check(async_session, dweller, stored_weapon, deliveries):
    await async_session.execute(
        update(Dweller)
        .where(col(Dweller.id) == dweller.id)
        .values(status=DwellerStatusEnum.EXPLORING)
        .execution_options(synchronize_session=False)
    )
    with pytest.raises(ResourceConflictException, match="outside"):
        await item_service.equip_item(async_session, item_id=stored_weapon.id, dweller_id=dweller.id, model=Weapon)
    await async_session.rollback()
    await async_session.refresh(stored_weapon)
    assert stored_weapon.dweller_id is None
    assert not deliveries[1]


async def test_swap_rolls_back_both_items_before_delivery(async_session, dweller, stored_weapon, deliveries):
    old = build_weapon({"name": "Old pistol"}, RarityEnum.COMMON)
    old.dweller_id = dweller.id
    async_session.add(old)
    await async_session.commit()
    wearer_id, storage_id = dweller.id, stored_weapon.storage_id

    def abort_after_swap(*_):
        raise RuntimeError("late swap")

    event.listen(async_session.sync_session, "after_flush_postexec", abort_after_swap)
    try:
        with pytest.raises(RuntimeError, match="late swap"):
            await item_service.equip_item(async_session, item_id=stored_weapon.id, dweller_id=wearer_id, model=Weapon)
    finally:
        event.remove(async_session.sync_session, "after_flush_postexec", abort_after_swap)
    await async_session.rollback()
    await async_session.refresh(old)
    await async_session.refresh(stored_weapon)
    assert (old.dweller_id, old.storage_id) == (wearer_id, None)
    assert (stored_weapon.dweller_id, stored_weapon.storage_id) == (None, storage_id)
    assert not deliveries[1]


async def test_swap_refreshes_cached_slot_before_displacing(async_session, dweller, stored_weapon, deliveries):
    replacement = build_weapon({"name": "Replacement"}, RarityEnum.COMMON, stored_weapon.storage_id)
    async_session.add(replacement)
    await async_session.commit()
    storage_id = stored_weapon.storage_id
    await async_session.execute(
        update(Weapon)
        .where(col(Weapon.id) == stored_weapon.id)
        .values(dweller_id=dweller.id, storage_id=None)
        .execution_options(synchronize_session=False)
    )
    await item_service.equip_item(async_session, item_id=replacement.id, dweller_id=dweller.id, model=Weapon)
    await async_session.refresh(stored_weapon)
    assert (stored_weapon.dweller_id, stored_weapon.storage_id) == (None, storage_id)
    assert [e[0] for e in deliveries[1]] == [GameEvent.ITEM_EQUIPPED]


async def test_equip_refuses_gear_an_expedition_took_after_the_access_check(async_session, dweller, stored_weapon):
    expedition_id = uuid4()
    await async_session.execute(
        update(Weapon)
        .where(col(Weapon.id) == stored_weapon.id)
        .values(storage_id=None, exploration_id=expedition_id)
        .execution_options(synchronize_session=False)
    )
    await async_session.commit()
    with pytest.raises(ResourceConflictException, match="expedition"):
        await item_service.equip_item(async_session, item_id=stored_weapon.id, dweller_id=dweller.id, model=Weapon)
    await async_session.rollback()
    await async_session.refresh(stored_weapon)
    assert (stored_weapon.dweller_id, stored_weapon.exploration_id) == (None, expedition_id)


@pytest.mark.parametrize("action", ["sell_item", "scrap_item"])
async def test_worn_gear_moved_to_an_expedition_cannot_be_sold_or_scrapped(
    async_session, dweller, stored_weapon, deliveries, action
):
    stored_weapon.dweller_id, stored_weapon.storage_id = dweller.id, None
    async_session.add(stored_weapon)
    await async_session.commit()
    await async_session.execute(
        update(Weapon)
        .where(col(Weapon.id) == stored_weapon.id)
        .values(dweller_id=None, exploration_id=uuid4())
        .execution_options(synchronize_session=False)
    )
    with pytest.raises(ResourceNotFoundException):
        await getattr(item_service, action)(async_session, item_id=stored_weapon.id, model=Weapon)
    await async_session.rollback()
    assert await count_rows(async_session, Weapon) == 1
    assert not deliveries[1]
