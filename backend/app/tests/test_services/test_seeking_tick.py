"""Room-seeking tick phase: threshold, capacity, cooldown, batch bound, flag off, journal integration."""

from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import func, select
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
from app.services.game_tick.seeking_tick import cooldown_remaining, process_seeking, reset_cooldowns
from app.tests.factory.dwellers import create_fake_dweller
from app.tests.factory.rooms import create_fake_room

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


async def test_flag_off_is_a_noop_without_queries(async_session, vault, dweller, monkeypatch):
    dweller.happiness = 0
    async_session.add(dweller)
    await async_session.commit()
    execute = AsyncMock(wraps=async_session.execute)
    with patch.object(async_session, "execute", execute):
        stats = await process_seeking(async_session, vault.id)
    assert stats == {"moved": 0, "skipped_no_capacity": 0, "skipped_cooldown": 0}
    execute.assert_not_awaited()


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
    occupants = await crud.dweller.count_in_room(async_session, room.id)
    assert occupants == 2
    moved, stayed = (first, second) if first.room_id == room.id else (second, first)
    await async_session.refresh(moved)
    await async_session.refresh(stayed)
    assert moved.room_id == room.id
    assert stayed.room_id is None


async def test_cooldown_blocks_back_to_back_moves(async_session, vault, dweller, monkeypatch):
    _enable(monkeypatch, seeking_cooldown_ticks=2)
    _retire_fixture_dweller(dweller)
    room_a = await _room(async_session, vault, **_LQ, size=6)  # capacity 4
    room_b = await _room(async_session, vault, name="Living Quarters II", category=RoomTypeEnum.CAPACITY, size=6)
    seeker = await _dweller(async_session, vault, happiness=10, status="IDLE", room_id=None)
    await async_session.commit()

    first = await process_seeking(async_session, vault.id)
    assert first["moved"] == 1
    assert cooldown_remaining(seeker.id) == 2

    seeker.room_id = None  # free the dweller again so a second move would be visible
    async_session.add(seeker)
    await async_session.commit()
    second = await process_seeking(async_session, vault.id)
    assert second == {"moved": 0, "skipped_no_capacity": 0, "skipped_cooldown": 1}
    assert cooldown_remaining(seeker.id) == 1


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
    assert cooldown_remaining(seeker.id) == 0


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
