"""Real item sales, rejections and transaction boundaries."""

from uuid import uuid4

import pytest
from sqlalchemy.exc import SQLAlchemyError

from app import crud
from app.core.enums import RarityEnum
from app.core.event_bus import GameEvent, event_bus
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

    kinds = (GameEvent.RESOURCE_COLLECTED, GameEvent.ITEM_SCRAPPED)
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
