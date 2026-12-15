"""Room-seeking tick phase: threshold, capacity, cooldown, batch bound, flag off, journal integration."""

import copy
from typing import Any
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import event, func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlmodel import col
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import AgeGroupEnum, RoomTypeEnum, SPECIALEnum
from app.core.game_config import game_config
from app.crud.social_event import canonical_pair
from app.models.dweller import Dweller
from app.models.social_event import SocialEvent
from app.schemas.dweller import DwellerCreate
from app.schemas.room import RoomCreate
from app.services.game_loop_service import game_loop_service
from app.services.game_tick.seeking_tick import (
    cooldown_remaining,
    finish_seeking,
    process_seeking,
    reset_cooldowns,
)
from app.tests.factory.dwellers import create_fake_dweller
from app.tests.factory.rooms import create_fake_room
from app.tests.factory.vaults import create_fake_vault
from app.utils.time import utcnow

_LQ = {"name": "Living Quarters", "category": RoomTypeEnum.CAPACITY, "ability": SPECIALEnum.CHARISMA}


async def _room(session: AsyncSession, vault, *, name="Weight room", category=RoomTypeEnum.TRAINING, **extra):
    data: dict[str, Any] = create_fake_room() | {"name": name, "category": category, **extra}
    return await crud.room.create(session, RoomCreate(**data, vault_id=vault.id))


async def _dweller(session: AsyncSession, vault, *, room=None, **fields):
    fields.setdefault("age_group", AgeGroupEnum.ADULT)
    dweller = await crud.dweller.create(session, DwellerCreate(**create_fake_dweller() | fields, vault_id=vault.id))
    if room is not None:
        dweller.room_id = room.id
        session.add(dweller)
    return dweller


def _enable(monkeypatch, **overrides):
    monkeypatch.setattr(game_config.features, "dweller_room_seeking", True)
    for name, value in overrides.items():
        monkeypatch.setattr(game_config.features, name, value)


def _retire_fixture_dweller(dweller) -> None:
    """The shared fixture dweller has random happiness; keep it out of the seeking pool."""
    dweller.happiness = 100
    dweller.status = "WORKING"
    dweller.room_id = None


@pytest.fixture(autouse=True)
def _clean_cooldowns():
    reset_cooldowns()
    yield
    reset_cooldowns()


async def test_flag_off_is_a_noop_without_queries(async_session, db_connection, vault, dweller, monkeypatch):
    dweller.happiness = 0
    async_session.add(dweller)
    await async_session.commit()

    # Count real cursor executions instead of swapping out the session layer.
    engine = db_connection.engine.sync_engine
    queries = 0

    def _count(conn, cursor, statement, parameters, context, executemany):
        nonlocal queries
        queries += 1

    event.listen(engine, "before_cursor_execute", _count)
    try:
        stats = await process_seeking(async_session, vault.id)
    finally:
        event.remove(engine, "before_cursor_execute", _count)

    assert stats == {"moved": 0, "skipped_no_capacity": 0, "skipped_cooldown": 0}
    assert queries == 0


async def test_threshold_boundary(async_session, vault, dweller, monkeypatch):
    _enable(monkeypatch, seeking_happiness_threshold=40)
    _retire_fixture_dweller(dweller)
    at_threshold = await _dweller(async_session, vault, happiness=40, status="IDLE", room_id=None)
    above = await _dweller(async_session, vault, happiness=41, status="IDLE", room_id=None)
    await async_session.commit()
    await _room(async_session, vault, **_LQ, size=3)
    await async_session.commit()

    stats = await process_seeking(async_session, vault.id)
    assert stats["moved"] == 1
    await finish_seeking(async_session, vault.id)
    await async_session.refresh(at_threshold)
    await async_session.refresh(above)
    assert at_threshold.room_id is not None
    assert above.room_id is None


async def test_capacity_is_never_overfilled(async_session, vault, dweller, monkeypatch):
    """The move goes through validate_room_assignment's advisory-locked count: one free slot, one move."""
    _enable(monkeypatch)
    _retire_fixture_dweller(dweller)
    room = await _room(async_session, vault, **_LQ, size=3)  # capacity 2
    await _dweller(async_session, vault, room=room, happiness=90, status="RESTING")
    first = await _dweller(async_session, vault, happiness=10, status="IDLE", room_id=None)
    second = await _dweller(async_session, vault, happiness=20, status="IDLE", room_id=None)
    await async_session.commit()

    stats = await process_seeking(async_session, vault.id)

    assert stats["moved"] == 1
    assert stats["skipped_no_capacity"] == 1
    await finish_seeking(async_session, vault.id)
    occupants = await crud.dweller.count_in_room(async_session, room.id)
    assert occupants == 2
    moved, stayed = (first, second) if first.room_id == room.id else (second, first)
    await async_session.refresh(moved)
    await async_session.refresh(stayed)
    assert moved.room_id == room.id
    assert stayed.room_id is None


@pytest.mark.parametrize("starts_in_company", [False, True])
async def test_seeker_without_affinity_seeks_company_not_the_emptiest_room(
    async_session, vault, dweller, monkeypatch, starts_in_company
):
    """Zero pull everywhere must break toward occupied rooms; free space alone isolates the seeker."""
    _enable(monkeypatch)
    _retire_fixture_dweller(dweller)
    company = await _room(async_session, vault, **_LQ, size=6)  # capacity 4
    empty = await _room(async_session, vault, name="Living Quarters II", category=RoomTypeEnum.CAPACITY, size=6)
    for _ in range(2):
        await _dweller(async_session, vault, room=company, happiness=90, status="RESTING")
    seeker = await _dweller(
        async_session, vault, room=company if starts_in_company else None, happiness=10, status="IDLE"
    )
    await async_session.commit()

    await process_seeking(async_session, vault.id)
    await finish_seeking(async_session, vault.id)

    await async_session.refresh(seeker)
    assert seeker.room_id == company.id
    assert await crud.dweller.count_in_room(async_session, empty.id) == 0


async def test_seeker_is_only_ranked_into_rooms_it_may_occupy(async_session, vault, dweller, monkeypatch):
    """A feral ghoul cannot WORK, so busier production company must not outrank Living Quarters."""
    _enable(monkeypatch)
    _retire_fixture_dweller(dweller)
    diner = await _room(
        async_session, vault, name="Diner", category=RoomTypeEnum.PRODUCTION, ability=SPECIALEnum.CHARISMA, size=6
    )
    quarters = await _room(async_session, vault, **_LQ, size=6)
    for _ in range(2):
        await _dweller(async_session, vault, room=diner, happiness=90, status="WORKING")
    await _dweller(async_session, vault, room=quarters, happiness=90, status="RESTING")
    feral = await _dweller(
        async_session,
        vault,
        happiness=10,
        status="IDLE",
        room_id=None,
        visual_attributes={"race": "ghoul", "state_of_being": "feral"},
    )
    await async_session.commit()

    stats = await process_seeking(async_session, vault.id)
    await finish_seeking(async_session, vault.id)

    assert stats["moved"] == 1
    await async_session.refresh(feral)
    assert feral.room_id == quarters.id


async def test_cooldown_blocks_back_to_back_moves(async_session, vault, dweller, monkeypatch):
    _enable(monkeypatch, seeking_cooldown_ticks=2)
    _retire_fixture_dweller(dweller)
    room_a = await _room(async_session, vault, **_LQ, size=6)  # capacity 4
    room_b = await _room(async_session, vault, name="Living Quarters II", category=RoomTypeEnum.CAPACITY, size=6)
    seeker = await _dweller(async_session, vault, happiness=10, status="IDLE", room_id=None)
    await async_session.commit()

    first = await process_seeking(async_session, vault.id)
    assert first["moved"] == 1
    await finish_seeking(async_session, vault.id)
    assert cooldown_remaining(vault.id, seeker.id) == 2

    seeker.room_id = None  # free the dweller again so a second move would be visible
    async_session.add(seeker)
    await async_session.commit()
    second = await process_seeking(async_session, vault.id)
    assert second == {"moved": 0, "skipped_no_capacity": 0, "skipped_cooldown": 1}
    assert cooldown_remaining(vault.id, seeker.id) == 1


async def test_batch_bound(async_session, vault, dweller, monkeypatch):
    _enable(monkeypatch, seeking_max_moves_per_tick=1)
    _retire_fixture_dweller(dweller)
    room = await _room(async_session, vault, **_LQ, size=9)  # capacity 6
    await async_session.commit()
    await _dweller(async_session, vault, happiness=10, status="IDLE", room_id=None)
    await _dweller(async_session, vault, happiness=20, status="IDLE", room_id=None)
    await async_session.commit()

    stats = await process_seeking(async_session, vault.id)

    assert stats["moved"] == 1
    assert stats["skipped_no_capacity"] == 0
    await finish_seeking(async_session, vault.id)
    assigned = (
        await async_session.execute(
            select(func.count())
            .select_from(Dweller)
            .where(col(Dweller.vault_id) == vault.id, col(Dweller.room_id) == room.id)
        )
    ).scalar_one()
    assert assigned == 1


async def test_validation_refusal_is_skipped_not_raised(async_session, vault, dweller, monkeypatch):
    """A non-reasoning adult whose best room refuses them (feral ghoul → PRODUCTION) is skipped, not raised."""
    _enable(monkeypatch, seeking_happiness_threshold=40)
    _retire_fixture_dweller(dweller)
    room = await _room(
        async_session, vault, name="Diner", category=RoomTypeEnum.PRODUCTION, ability=SPECIALEnum.CHARISMA, size=3
    )
    await _dweller(async_session, vault, room=room, happiness=90, status="RESTING")
    seeker = await _dweller(
        async_session,
        vault,
        happiness=10,
        status="IDLE",
        room_id=None,
        visual_attributes={"race": "ghoul", "state_of_being": "feral"},
    )
    await async_session.commit()

    stats = await process_seeking(async_session, vault.id)

    assert stats["moved"] == 0
    assert stats["skipped_no_capacity"] == 1
    await async_session.refresh(seeker)
    assert seeker.room_id is None
    assert cooldown_remaining(vault.id, seeker.id) == 0


async def test_assignment_during_scan_is_not_undone(async_session, vault, dweller, monkeypatch):
    """A player assignment flipping the seeker to WORKING between scan and move is not undone."""
    _enable(monkeypatch, seeking_happiness_threshold=40)
    _retire_fixture_dweller(dweller)
    room = await _room(async_session, vault, **_LQ, size=6)
    await _dweller(async_session, vault, room=room, happiness=90, status="RESTING")
    seeker = await _dweller(async_session, vault, happiness=10, status="IDLE", room_id=None)
    await async_session.commit()

    # The locked re-read sees WORKING (as a concurrent player assignment would): skip the move.
    working = copy.copy(seeker)
    working.status = "WORKING"
    monkeypatch.setattr(crud.dweller, "get_for_update", AsyncMock(return_value=working))

    stats = await process_seeking(async_session, vault.id)

    assert stats == {"moved": 0, "skipped_no_capacity": 0, "skipped_cooldown": 0}
    await async_session.refresh(seeker)
    assert seeker.room_id is None


async def test_freed_slot_visible_to_later_seeker_same_batch(async_session, vault, dweller, monkeypatch):
    """A mover leaves room A; the next seeker in the same batch sees A's freed worker slot."""
    from app.services.relationship_service import relationship_service

    _enable(monkeypatch, seeking_happiness_threshold=40)
    _retire_fixture_dweller(dweller)
    room_a = await _room(async_session, vault, name="LQ A", category=RoomTypeEnum.CAPACITY, size=3)  # capacity 2
    room_c = await _room(async_session, vault, name="LQ C", category=RoomTypeEnum.CAPACITY, size=9)
    host = await _dweller(async_session, vault, room=room_a, happiness=90, status="RESTING")
    friend = await _dweller(async_session, vault, room=room_c, happiness=90, status="RESTING")
    mover = await _dweller(async_session, vault, happiness=5, status="IDLE", room_id=room_a.id)
    next_seeker = await _dweller(async_session, vault, happiness=6, status="IDLE", room_id=None)
    # Real pulls: the mover toward its friend in C, the next seeker toward the host in A.
    for a, b in ((host.id, next_seeker.id), (friend.id, mover.id)):
        rel = await relationship_service.get_or_create_relationship(async_session, a, b)
        rel.affinity = 50
        async_session.add(rel)
    await async_session.commit()

    stats = await process_seeking(async_session, vault.id)

    assert stats["moved"] == 2
    await finish_seeking(async_session, vault.id)
    await async_session.refresh(mover)
    await async_session.refresh(next_seeker)
    assert mover.room_id == room_c.id
    # The affinity pull wins only because A's freed slot is visible in this batch's scan.
    assert next_seeker.room_id == room_a.id


async def test_production_room_apprentice_does_not_consume_worker_slot(async_session, vault, dweller, monkeypatch):
    """A production room's apprentice sits outside worker capacity, so a seeking adult still fits."""
    _enable(monkeypatch, seeking_happiness_threshold=40)
    _retire_fixture_dweller(dweller)
    room = await _room(
        async_session, vault, name="Diner", category=RoomTypeEnum.PRODUCTION, ability=SPECIALEnum.CHARISMA, size=3
    )  # capacity 2
    await _dweller(async_session, vault, room=room, happiness=90, status="RESTING")  # real worker
    apprentice = await _dweller(
        async_session, vault, room=room, happiness=90, status="RESTING", age_group=AgeGroupEnum.TEEN
    )
    apprentice.apprentice_started_at = utcnow()
    apprentice.apprentice_stat = SPECIALEnum.CHARISMA
    async_session.add(apprentice)
    seeker = await _dweller(async_session, vault, happiness=10, status="IDLE", room_id=None)
    await async_session.commit()

    stats = await process_seeking(async_session, vault.id)

    assert stats["moved"] == 1
    await finish_seeking(async_session, vault.id)
    await async_session.refresh(seeker)
    assert seeker.room_id == room.id


async def test_cooldowns_are_vault_scoped(async_session, vault, dweller, monkeypatch):
    """Vault B's ticks must not clear (or modify) vault A's cooldown; A's own tick decrements it."""
    from app.schemas.vault import VaultCreateWithUserID

    _enable(monkeypatch, seeking_cooldown_ticks=5)
    _retire_fixture_dweller(dweller)
    room = await _room(async_session, vault, **_LQ, size=6)
    seeker = await _dweller(async_session, vault, happiness=10, status="IDLE", room_id=None)
    # A second vault: the game loop runs many vaults through one process_seeking age step.
    vault_b = await crud.vault.create(
        async_session,
        obj_in=VaultCreateWithUserID(**create_fake_vault(), user_id=vault.user_id),
    )
    await async_session.commit()

    stats = await process_seeking(async_session, vault.id)
    assert stats["moved"] == 1
    await finish_seeking(async_session, vault.id)
    assert cooldown_remaining(vault.id, seeker.id) == 5

    for _ in range(3):
        await process_seeking(async_session, vault_b.id)

    assert cooldown_remaining(vault.id, seeker.id) == 5
    assert cooldown_remaining(vault_b.id, seeker.id) == 0

    # A's next tick ages its own entry down.
    await process_seeking(async_session, vault.id)
    assert cooldown_remaining(vault.id, seeker.id) == 4


async def test_finish_seeking_commits_move_then_sets_cooldown(async_session, vault, dweller, monkeypatch):
    """Moves only become durable (and cooldown-assigned) once finish_seeking commits."""
    _enable(monkeypatch, seeking_cooldown_ticks=3)
    _retire_fixture_dweller(dweller)
    room = await _room(async_session, vault, **_LQ, size=6)
    seeker = await _dweller(async_session, vault, happiness=10, status="IDLE", room_id=None)
    await async_session.commit()

    stats = await process_seeking(async_session, vault.id)
    assert stats["moved"] == 1
    assert cooldown_remaining(vault.id, seeker.id) == 0  # not yet applied before the commit

    await finish_seeking(async_session, vault.id)

    assert cooldown_remaining(vault.id, seeker.id) == 3
    await async_session.refresh(seeker)
    assert seeker.room_id == room.id


async def test_failed_finish_seeking_commit_leaves_no_cooldown(async_session, vault, dweller, monkeypatch):
    """A failed commit consumes the parked ids but must not leave a phantom cooldown."""
    _enable(monkeypatch, seeking_cooldown_ticks=3)
    _retire_fixture_dweller(dweller)
    await _room(async_session, vault, **_LQ, size=6)
    seeker = await _dweller(async_session, vault, happiness=10, status="IDLE", room_id=None)
    await async_session.commit()

    stats = await process_seeking(async_session, vault.id)
    assert stats["moved"] == 1

    monkeypatch.setattr(async_session, "commit", AsyncMock(side_effect=SQLAlchemyError("boom")))
    with pytest.raises(SQLAlchemyError):
        await finish_seeking(async_session, vault.id)

    assert cooldown_remaining(vault.id, seeker.id) == 0


async def test_seeking_move_lands_in_same_tick_ambient_journal(async_session, vault, dweller, monkeypatch):
    """A seeking move into Living Quarters produces a co-location journal row on the same tick."""
    from app.services.relationship_service import relationship_service

    _enable(monkeypatch)
    _retire_fixture_dweller(dweller)
    room = await _room(async_session, vault, **_LQ, size=6)
    host = await _dweller(
        async_session, vault, room=room, happiness=90, status="RESTING", charisma=8, age_group=AgeGroupEnum.ADULT
    )
    seeker = await _dweller(
        async_session, vault, happiness=10, status="IDLE", room_id=None, charisma=8, age_group=AgeGroupEnum.ADULT
    )
    await relationship_service.get_or_create_relationship(async_session, host.id, seeker.id)
    await async_session.commit()

    stats = await process_seeking(async_session, vault.id)
    assert stats["moved"] == 1
    await finish_seeking(async_session, vault.id)
    await async_session.refresh(seeker)
    assert seeker.room_id == room.id

    await game_loop_service._update_room_relationships(async_session, vault.id)

    pair = canonical_pair(host.id, seeker.id)
    rows = (
        await async_session.execute(
            select(func.count())
            .select_from(SocialEvent)
            .where(col(SocialEvent.dweller_1_id) == pair[0], col(SocialEvent.dweller_2_id) == pair[1])
        )
    ).scalar_one()
    assert rows >= 1
