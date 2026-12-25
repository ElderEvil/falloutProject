"""An equip in flight must protect the item against a second writer."""

import asyncio

import pytest
from sqlalchemy import delete, text
from sqlalchemy.ext.asyncio import async_sessionmaker
from sqlmodel import col
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import RarityEnum
from app.models.junk import Junk
from app.models.storage import Storage
from app.models.weapon import Weapon
from app.schemas.dweller import DwellerCreate
from app.services.item_service import item_service
from app.tests.factory.dwellers import create_fake_adult_dweller
from app.tests.test_db.test_collectible_award_concurrency import vault_with_dweller
from app.utils.exceptions import ResourceConflictException
from app.utils.item_factory import build_weapon

pytest_plugins = ["app.tests.test_alembic._support"]


@pytest.mark.integration
@pytest.mark.parametrize("action", ["sell", "scrap", "equip", "swap", "scrap_after_vault_lock"])
async def test_waiting_writer_rechecks_owner_after_equip(live_pg_engine, action) -> None:
    maker = async_sessionmaker(live_pg_engine, class_=AsyncSession, expire_on_commit=False)
    async with maker() as first, maker() as second:
        _, vault, wearer = await vault_with_dweller(first)
        other = await crud.dweller.create(first, DwellerCreate(**create_fake_adult_dweller(), vault_id=vault.id))
        storage = await crud.vault.create_storage(db_session=first, vault_id=vault.id)
        storage.max_space = 20
        item = build_weapon({"name": "Test pistol", "value": 50}, RarityEnum.COMMON, storage.id)
        replacement = build_weapon({"name": "Replacement"}, RarityEnum.COMMON, storage.id)
        first.add_all([item, replacement])
        await first.commit()
        caps = vault.bottle_caps
        storage_id, item_ids = storage.id, (item.id, replacement.id)

        # Keep the pre-equip instance alive, as a prior access check can do.
        cached = await second.get(Weapon, item.id)
        assert cached is not None
        assert cached.dweller_id is None
        pid = await second.scalar(text("SELECT pg_backend_pid()"))
        if action == "scrap_after_vault_lock":
            await crud.vault.lock_for_update(first, vault.id)
        else:
            await crud.weapon.equip(db_session=first, item_id=item.id, dweller_id=wearer.id, commit=False)

        async def compete():
            if action == "swap":
                return await item_service.equip_item(second, item_id=replacement.id, model=Weapon, dweller_id=wearer.id)
            if action == "equip":
                return await item_service.equip_item(second, item_id=item.id, model=Weapon, dweller_id=other.id)
            operation = item_service.sell_item if action == "sell" else item_service.scrap_item
            return await operation(second, item_id=item.id, model=Weapon)

        # Release the winner only once PostgreSQL confirms the contender is waiting.
        task = asyncio.create_task(compete())
        try:
            async with asyncio.timeout(10):
                blocked = text("SELECT pg_backend_pid() = ANY(pg_blocking_pids(:pid))")
                while not await first.scalar(blocked, {"pid": pid}):
                    if task.done():
                        pytest.fail(f"Writer finished before lock release: {task.exception()}")
                if action == "scrap_after_vault_lock":
                    await crud.weapon.equip(db_session=first, item_id=item.id, dweller_id=wearer.id, commit=False)
                await first.commit()
                if action == "swap":
                    await task
                    await first.refresh(replacement)
                    await first.refresh(item)
                    assert replacement.dweller_id == wearer.id
                    assert replacement.storage_id is None
                    assert item.dweller_id is None
                    assert item.storage_id == storage_id
                    return
                with pytest.raises(ResourceConflictException, match="equipped"):
                    await task
            await second.rollback()
            await first.refresh(item)
            await first.refresh(vault)
            assert item.dweller_id == wearer.id
            assert vault.bottle_caps == caps
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            await second.rollback()
            await first.rollback()
            async with live_pg_engine.begin() as conn:
                await conn.execute(delete(Weapon).where(col(Weapon.id).in_(item_ids)))
                await conn.execute(delete(Junk).where(col(Junk.storage_id) == storage_id))
                await conn.execute(delete(Storage).where(col(Storage.id) == storage_id))


@pytest.mark.integration
async def test_equip_leaves_the_vault_open_to_foreign_key_checks(live_pg_engine) -> None:
    """An expedition departure holds its dweller, then checks the vault: equip must not close that circle."""
    maker = async_sessionmaker(live_pg_engine, class_=AsyncSession, expire_on_commit=False)
    async with maker() as first, maker() as second:
        _, vault, wearer = await vault_with_dweller(first)
        storage = await crud.vault.create_storage(db_session=first, vault_id=vault.id)
        item = build_weapon({"name": "Test pistol"}, RarityEnum.COMMON, storage.id)
        first.add(item)
        await first.commit()
        vault_id, storage_id, item_id = vault.id, storage.id, item.id
        try:
            await crud.weapon.equip(db_session=first, item_id=item_id, dweller_id=wearer.id, commit=False)
            # The lock PostgreSQL takes to check a foreign key; NOWAIT raises if equip blocks it.
            check = text("SELECT id FROM vault WHERE id = :id FOR KEY SHARE NOWAIT")
            assert await second.scalar(check, {"id": vault_id}) == vault_id
        finally:
            await second.rollback()
            await first.rollback()
            async with live_pg_engine.begin() as conn:
                await conn.execute(delete(Weapon).where(col(Weapon.id) == item_id))
                await conn.execute(delete(Storage).where(col(Storage.id) == storage_id))
