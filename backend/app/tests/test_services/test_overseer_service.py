"""Overseer appointment, recall and the capacity they buy, against the in-memory schema."""

import pytest

from app import crud
from app.core.enums import AgeGroupEnum, GenderEnum, RarityEnum
from app.options.petitions import (
    CASE_CAPACITY_BASE,
    CASE_CAPACITY_WITH_OVERSEER,
    OVERSEER_AUTHORITY_THRESHOLD,
)
from app.schemas.dweller import DwellerCreate
from app.services.overseer_service import appoint, authority, case_capacity, get_overseer, recall
from app.utils.exceptions import ResourceNotFoundException, ValidationException
from app.utils.time import utcnow


async def _dweller(
    session, vault, first_name: str, *, age_group=AgeGroupEnum.ADULT, charisma: int = 5, dead: bool = False
):
    dweller = await crud.dweller.create(
        session,
        DwellerCreate(
            first_name=first_name,
            last_name="Tester",
            gender=GenderEnum.FEMALE,
            rarity=RarityEnum.COMMON,
            age_group=age_group,
            birth_date=utcnow(),
            vault_id=vault.id,
        ),
    )
    dweller.charisma = charisma
    dweller.is_dead = dead
    session.add(dweller)
    await session.commit()
    return dweller


async def test_empty_chair_is_vacant_on_read(async_session, vault) -> None:
    assert await get_overseer(async_session, vault) is None
    assert case_capacity(0) == CASE_CAPACITY_BASE


async def test_appoint_seats_a_living_adult_and_is_idempotent(async_session, vault) -> None:
    dweller = await _dweller(async_session, vault, "Ada", charisma=OVERSEER_AUTHORITY_THRESHOLD + 1)

    assert await appoint(async_session, vault, dweller.id) == dweller
    await async_session.refresh(vault)
    assert vault.overseer_id == dweller.id

    assert await appoint(async_session, vault, dweller.id) == dweller

    seated = await get_overseer(async_session, vault)
    assert seated is not None
    assert seated.id == dweller.id
    assert authority(seated) == OVERSEER_AUTHORITY_THRESHOLD + 1
    assert case_capacity(authority(seated)) == CASE_CAPACITY_WITH_OVERSEER


async def test_appoint_refuses_a_foreign_dead_or_child_dweller(async_session, vault, user_with_vault) -> None:
    dead = await _dweller(async_session, vault, "Ada", dead=True)
    child = await _dweller(async_session, vault, "Bea", age_group=AgeGroupEnum.CHILD)
    _other_user, other_vault = user_with_vault
    stranger = await _dweller(async_session, other_vault, "Cid")

    with pytest.raises(ValidationException):
        await appoint(async_session, vault, dead.id)
    with pytest.raises(ValidationException):
        await appoint(async_session, vault, child.id)
    with pytest.raises(ResourceNotFoundException):
        await appoint(async_session, vault, stranger.id)

    await async_session.refresh(vault)
    assert vault.overseer_id is None


async def test_a_dead_holder_reads_as_vacant(async_session, vault) -> None:
    dweller = await _dweller(async_session, vault, "Ada")
    await appoint(async_session, vault, dweller.id)

    dweller.is_dead = True
    async_session.add(dweller)
    await async_session.commit()
    await async_session.refresh(vault)

    assert await get_overseer(async_session, vault) is None


async def test_a_soft_deleted_holder_reads_as_vacant_and_loses_the_extra_case(async_session, vault) -> None:
    dweller = await _dweller(async_session, vault, "Ada", charisma=OVERSEER_AUTHORITY_THRESHOLD + 1)
    await appoint(async_session, vault, dweller.id)

    await crud.dweller.delete(async_session, dweller.id)
    await async_session.refresh(vault)

    overseer = await get_overseer(async_session, vault)
    assert overseer is None
    assert case_capacity(0 if overseer is None else authority(overseer)) == CASE_CAPACITY_BASE


async def test_appoint_refuses_a_soft_deleted_dweller(async_session, vault) -> None:
    dweller = await _dweller(async_session, vault, "Ada")
    await crud.dweller.delete(async_session, dweller.id)

    with pytest.raises(ValidationException):
        await appoint(async_session, vault, dweller.id)

    await async_session.refresh(vault)
    assert vault.overseer_id is None


async def test_recall_clears_the_seat_and_is_idempotent(async_session, vault) -> None:
    dweller = await _dweller(async_session, vault, "Ada")
    await appoint(async_session, vault, dweller.id)

    await recall(async_session, vault)
    await async_session.refresh(vault)
    assert vault.overseer_id is None

    await recall(async_session, vault)
    await async_session.refresh(vault)
    assert vault.overseer_id is None
