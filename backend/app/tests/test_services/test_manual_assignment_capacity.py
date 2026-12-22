"""Manual assignment must respect room worker capacity (issue #990).

Automatic assignment counts worker slots via calculate_room_capacity (2 dwellers per 3
size units) while the manual move_to_room path persisted without a check, so a full room
accepted one more dweller and two concurrent moves could both take the last slot.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from unittest.mock import AsyncMock, patch
from uuid import UUID, uuid4

import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import AgeGroupEnum, DwellerStatusEnum, GenderEnum, RarityEnum, RoomTypeEnum, SPECIALEnum
from app.models.dweller import Dweller
from app.models.room import Room
from app.models.vault import Vault
from app.schemas.dweller import DwellerCreate
from app.schemas.room import RoomCreate
from app.schemas.user import UserCreate
from app.schemas.vault import VaultCreateWithUserID
from app.services.dweller_assignment_service import dweller_assignment_service
from app.services.dweller_service import dweller_service
from app.services.room_assignment_policy import calculate_room_capacity
from app.tests.factory.vaults import random_vault_number
from app.utils.exceptions import ResourceConflictException, ValidationException

pytest_plugins = ["app.tests.test_alembic._support"]


def _production_room_create(
    vault_id: UUID, *, name: str, x: int, ability: SPECIALEnum = SPECIALEnum.STRENGTH
) -> RoomCreate:
    """A size-3 production room: 2 adult worker slots plus one apprentice slot."""
    return RoomCreate(
        vault_id=vault_id,
        name=name,
        category=RoomTypeEnum.PRODUCTION,
        ability=ability,
        base_cost=100,
        incremental_cost=25,
        t2_upgrade_cost=500,
        t3_upgrade_cost=1500,
        size_min=3,
        size_max=9,
        size=3,
        tier=1,
        coordinate_x=x,
        coordinate_y=1,
    )


async def _create_room(
    session: AsyncSession,
    vault_id: UUID,
    *,
    name: str,
    x: int,
    category: RoomTypeEnum = RoomTypeEnum.PRODUCTION,
    ability: SPECIALEnum = SPECIALEnum.STRENGTH,
) -> Room:
    payload = _production_room_create(vault_id, name=name, x=x, ability=ability).model_copy(
        update={"category": category}
    )
    return await crud.room.create(session, obj_in=payload)


SPECIAL_FIVE = dict.fromkeys(("strength", "perception", "endurance", "charisma", "intelligence", "agility", "luck"), 5)


def _dweller_create(vault_id: UUID, surname: str, age_group: AgeGroupEnum) -> DwellerCreate:
    return DwellerCreate(
        vault_id=vault_id,
        first_name="Occupant",
        last_name=surname,
        gender=GenderEnum.MALE,
        rarity=RarityEnum.COMMON,
        age_group=age_group,
        level=1,
        max_health=100,
        health=100,
        happiness=50,
        **SPECIAL_FIVE,
    )


async def _create_adult(session: AsyncSession, vault_id: UUID, surname: str) -> Dweller:
    return await crud.dweller.create(session, obj_in=_dweller_create(vault_id, surname, AgeGroupEnum.ADULT))


async def _create_youth(session: AsyncSession, vault_id: UUID, surname: str) -> Dweller:
    return await crud.dweller.create(session, obj_in=_dweller_create(vault_id, surname, AgeGroupEnum.CHILD))


async def _occupants(session: AsyncSession, room: Room) -> int:
    return await crud.dweller.count_in_room(session, room.id)


async def _fill_room(session: AsyncSession, room: Room, vault_id: UUID, *surnames: str) -> list[Dweller]:
    dwellers = [await _create_adult(session, vault_id, name) for name in surnames]
    for dweller in dwellers:
        await dweller_service.move_to_room(session, dweller.id, room.id)
    return dwellers


@pytest.mark.asyncio
async def test_full_production_room_rejects_manual_move(async_session: AsyncSession, vault: Vault) -> None:
    room = await _create_room(async_session, vault.id, name="Power Generator", x=10)
    assert calculate_room_capacity(room.size) == 2
    await _fill_room(async_session, room, vault.id, "First", "Second")
    third = await _create_adult(async_session, vault.id, "Third")
    assert await _occupants(async_session, room) == 2
    with pytest.raises(ResourceConflictException, match="full capacity"):
        await dweller_service.move_to_room(async_session, third.id, room.id)
    assert await _occupants(async_session, room) == 2


@pytest.mark.asyncio
async def test_moving_between_rooms_frees_and_uses_slots(async_session: AsyncSession, vault: Vault) -> None:
    full_room = await _create_room(async_session, vault.id, name="Power Generator", x=10)
    spare_room = await _create_room(async_session, vault.id, name="Water Treatment", x=13)
    first, _ = await _fill_room(async_session, full_room, vault.id, "First", "Second")
    await dweller_service.move_to_room(async_session, first.id, spare_room.id)
    assert await _occupants(async_session, full_room) == 1
    third = await _create_adult(async_session, vault.id, "Third")
    await dweller_service.move_to_room(async_session, third.id, full_room.id)
    assert await _occupants(async_session, full_room) == 2


@pytest.mark.asyncio
async def test_manual_assignment_rejects_feral_ghoul_worker(async_session: AsyncSession, vault: Vault) -> None:
    room = await _create_room(async_session, vault.id, name="Power Generator", x=11)
    feral = await _create_adult(async_session, vault.id, "Feral")
    feral.visual_attributes = {"race": "ghoul", "state_of_being": "feral"}
    async_session.add(feral)
    await async_session.commit()
    await async_session.refresh(feral)
    with pytest.raises(ValidationException, match="purposeful"):
        await dweller_service.move_to_room(async_session, feral.id, room.id)
    await async_session.refresh(feral)
    assert feral.room_id is None


@pytest.mark.asyncio
async def test_junior_slot_sits_outside_full_worker_capacity(async_session: AsyncSession, vault: Vault) -> None:
    room = await _create_room(async_session, vault.id, name="Power Generator", x=10)
    await _fill_room(async_session, room, vault.id, "First", "Second")
    youth = await _create_youth(async_session, vault.id, "Junior")
    await dweller_service.move_to_room(async_session, youth.id, room.id)
    placed = await crud.dweller.get(async_session, youth.id)
    assert placed.apprentice_stat == SPECIALEnum.STRENGTH
    extra_youth = await _create_youth(async_session, vault.id, "Extra")
    with pytest.raises(ValidationException, match="already has an apprentice"):
        await dweller_service.move_to_room(async_session, extra_youth.id, room.id)


@pytest.mark.asyncio
async def test_bulk_assignment_does_not_overfill_a_stale_slot(async_session: AsyncSession, vault: Vault) -> None:
    # Bulk auto-assign re-checks capacity at persist time. The slot count is computed up front; a
    # room that filled after selection must not be overfilled by the persist pass — the leftover
    # dweller stays unassigned.
    room = await _create_room(async_session, vault.id, name="Power Generator", x=10)
    await _fill_room(async_session, room, vault.id, "First", "Second")
    leftover = await _create_adult(async_session, vault.id, "Leftover")
    result = await dweller_assignment_service._persist_room_assignment(async_session, leftover.id, room)
    assert await _occupants(async_session, room) == 2
    assert result is False
    assert (await crud.dweller.get(async_session, leftover.id)).room_id is None


@pytest.mark.asyncio
@pytest.mark.parametrize("category", [RoomTypeEnum.PRODUCTION, RoomTypeEnum.TRAINING])
async def test_bulk_retries_candidate_in_next_room_when_first_is_busy(
    async_session: AsyncSession, vault: Vault, category: RoomTypeEnum
) -> None:
    rooms = [await _create_room(async_session, vault.id, name=f"Room {x}", x=x, category=category) for x in (10, 13)]
    candidate = await _create_adult(async_session, vault.id, "Retry")
    assignments: list[dict[str, str]] = []
    with patch(
        "app.services.room_assignment_policy.db_locks.try_advisory_xact_lock", new=AsyncMock(side_effect=[False, True])
    ):
        remaining = await dweller_assignment_service._assign_ability_dwellers(
            SPECIALEnum.STRENGTH, rooms, async_session, [candidate], assignments, set(), 1
        )
    await async_session.refresh(candidate)
    assert (candidate.room_id, remaining) == (rooms[1].id, [])
    assert len(assignments) == 1
    assert assignments[0]["room_id"] == str(rooms[1].id)


def _behemoth(vault_id) -> DwellerCreate:
    payload = _dweller_create(vault_id, "Behemoth", AgeGroupEnum.ADULT)
    return payload.model_copy(update={"visual_attributes": {"race": "super_mutant", "state_of_being": "behemoth"}})


async def _create_behemoth(session: AsyncSession, vault_id) -> Dweller:
    return await crud.dweller.create(session, obj_in=_behemoth(vault_id))


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("name", "category", "expected_status"),
    [
        ("Living Quarters", RoomTypeEnum.CAPACITY, DwellerStatusEnum.RESTING),
        ("Arena", RoomTypeEnum.ARENA, DwellerStatusEnum.IDLE),
    ],
)
async def test_a_behemoth_can_be_housed_and_can_fight(
    async_session: AsyncSession, vault: Vault, name: str, category: RoomTypeEnum, expected_status: DwellerStatusEnum
) -> None:
    """The rules grant a behemoth exactly two things: a bed and a fight. Both need a room (#1751)."""
    room = await _create_room(async_session, vault.id, name=name, x=10, category=category)
    behemoth = await _create_behemoth(async_session, vault.id)

    await dweller_service.move_to_room(async_session, behemoth.id, room.id)

    placed = await crud.dweller.get(async_session, behemoth.id)
    assert (placed.room_id, placed.status) == (room.id, expected_status)


@pytest.mark.asyncio
async def test_a_behemoth_stays_closed_out_of_production_rooms(async_session: AsyncSession, vault: Vault) -> None:
    room = await _create_room(async_session, vault.id, name="Power Generator", x=10)
    behemoth = await _create_behemoth(async_session, vault.id)

    with pytest.raises(ValidationException, match="purposeful"):
        await dweller_service.move_to_room(async_session, behemoth.id, room.id)

    assert (await crud.dweller.get(async_session, behemoth.id)).room_id is None


@pytest.mark.asyncio
async def test_feral_ghoul_can_be_housed_but_not_posted(async_session: AsyncSession, vault: Vault) -> None:
    """A feral ghoul hits the same dead end, so the housing gate covers both bodies."""
    living = await _create_room(async_session, vault.id, name="Living Quarters", x=10, category=RoomTypeEnum.CAPACITY)
    generator = await _create_room(async_session, vault.id, name="Power Generator", x=13)
    feral = await _create_adult(async_session, vault.id, "Feral")
    feral.visual_attributes = {"race": "ghoul", "state_of_being": "feral"}
    async_session.add(feral)
    await async_session.commit()

    with pytest.raises(ValidationException, match="purposeful"):
        await dweller_service.move_to_room(async_session, feral.id, generator.id)

    await dweller_service.move_to_room(async_session, feral.id, living.id)
    assert (await crud.dweller.get(async_session, feral.id)).room_id == living.id


@pytest.mark.asyncio
async def test_a_reasoning_mutant_still_works_and_still_reaches_the_arena(
    async_session: AsyncSession, vault: Vault
) -> None:
    """Per-room actions must not close production for the sane, nor shut the Arena to reasoning bodies."""
    arena = await _create_room(async_session, vault.id, name="Arena", x=10, category=RoomTypeEnum.ARENA)
    generator = await _create_room(async_session, vault.id, name="Power Generator", x=13)
    mutant = await _create_adult(async_session, vault.id, "Mutant")
    mutant.visual_attributes = {"race": "super_mutant", "state_of_being": "average"}
    async_session.add(mutant)
    await async_session.commit()

    await dweller_service.move_to_room(async_session, mutant.id, generator.id)
    assert (await crud.dweller.get(async_session, mutant.id)).room_id == generator.id

    await dweller_service.move_to_room(async_session, mutant.id, arena.id)
    assert (await crud.dweller.get(async_session, mutant.id)).room_id == arena.id


# Live-PostgreSQL race: the last free worker slot goes to exactly one request


@pytest_asyncio.fixture
async def production_ctx(live_pg_engine: AsyncEngine) -> AsyncIterator[dict]:
    """One vault with a size-3 production room and adult dwellers, removed afterwards."""
    maker = async_sessionmaker(live_pg_engine, class_=AsyncSession, expire_on_commit=False)
    suffix = uuid4().hex[:8]
    async with maker() as session:
        user = await crud.user.create(
            session,
            obj_in=UserCreate(
                username=f"capacity-{suffix}", email=f"capacity-{suffix}@example.com", password="secret-password-123"
            ),
        )
        vault = await crud.vault.create(
            session,
            obj_in=VaultCreateWithUserID(
                number=random_vault_number(), bottle_caps=100_000, population_max=200, user_id=user.id
            ),
        )
        room = await _create_room(session, vault.id, name="Power Generator", x=10)
        dwellers = [
            await crud.dweller.create(session, obj_in=_dweller_create(vault.id, f"Racer{i}", AgeGroupEnum.ADULT))
            for i in range(3)
        ]
        ids = {
            "maker": maker,
            "vault_id": vault.id,
            "room_id": room.id,
            "dweller_ids": [dweller.id for dweller in dwellers],
            "user_id": user.id,
        }
    try:
        yield ids
    finally:
        async with maker() as session:
            for statement in (
                "DELETE FROM notification WHERE vault_id = :vault_id",
                "DELETE FROM training WHERE vault_id = :vault_id",
                "DELETE FROM room WHERE vault_id = :vault_id",
                "DELETE FROM dweller WHERE vault_id = :vault_id",
                "DELETE FROM vault WHERE id = :vault_id",
            ):
                await session.execute(text(statement), {"vault_id": ids["vault_id"]})
            await session.execute(text('DELETE FROM "user" WHERE id = :user_id'), {"user_id": ids["user_id"]})
            await session.commit()


@pytest.mark.integration
@pytest.mark.asyncio
async def test_two_concurrent_production_moves_admit_only_one(production_ctx: dict) -> None:
    # Real two-request race on the last worker slot: one succeeds, one conflicts.
    room_id = production_ctx["room_id"]
    dweller_ids = production_ctx["dweller_ids"]
    async with production_ctx["maker"]() as session:
        await dweller_service.move_to_room(session, dweller_ids[0], room_id)

    async def assign(dweller_id) -> object:
        async with production_ctx["maker"]() as session:
            return await dweller_service.move_to_room(session, dweller_id, room_id)

    results = await asyncio.gather(assign(dweller_ids[1]), assign(dweller_ids[2]), return_exceptions=True)
    successes = [r for r in results if not isinstance(r, BaseException)]
    conflicts = [r for r in results if isinstance(r, ResourceConflictException)]
    async with production_ctx["maker"]() as reader:
        occupants = await crud.dweller.count_in_room(reader, room_id)
    assert len(successes) == 1, results
    assert len(conflicts) == 1, results
    assert occupants == 2


@pytest.mark.integration
@pytest.mark.asyncio
async def test_bulk_and_manual_race_for_last_slot(production_ctx: dict) -> None:
    maker = production_ctx["maker"]
    vault_id = production_ctx["vault_id"]
    room_id = production_ctx["room_id"]
    prefill_id, _, manual_id = production_ctx["dweller_ids"]
    async with maker() as session:
        spare = await _create_room(
            session,
            vault_id,
            name="Athletics Room",
            x=16,
            category=RoomTypeEnum.TRAINING,
            ability=SPECIALEnum.INTELLIGENCE,
        )
        # Prefill one of the two target slots; park the manual mover in the training room
        # so the bulk production flow cannot take it itself.
        await dweller_service.move_to_room(session, prefill_id, room_id)
        await dweller_service.move_to_room(session, manual_id, spare.id)

    async def manual() -> object:
        async with maker() as session:
            return await dweller_service.move_to_room(session, manual_id, room_id)

    async def bulk() -> object:
        async with maker() as session:
            return await dweller_assignment_service.auto_assign_production_rooms(session, vault_id)

    manual_res, bulk_res = await asyncio.gather(manual(), bulk(), return_exceptions=True)
    manual_ok = not isinstance(manual_res, BaseException)
    bulk_took_target = isinstance(bulk_res, dict) and any(
        entry["room_id"] == str(room_id) for entry in bulk_res["assignments"]
    )
    async with maker() as reader:
        occupants = await crud.dweller.count_in_room(reader, room_id)
    assert manual_ok ^ bulk_took_target
    if not manual_ok:
        assert isinstance(manual_res, ResourceConflictException)
    assert occupants == 2
