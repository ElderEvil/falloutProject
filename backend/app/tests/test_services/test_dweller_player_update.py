"""Player edits preserve stored visual attributes and cannot write progression."""

from uuid import uuid4

import pytest
from sqlalchemy import event, update
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession

from app import crud
from app.core.enums import DwellerStatusEnum, RoomTypeEnum, SPECIALEnum, TrainingStatus
from app.crud import training as training_crud
from app.models.arena_state import ArenaState
from app.models.dweller import Dweller
from app.models.room import Room
from app.models.training import Training
from app.schemas.dweller import DwellerCreate, DwellerUpdateRequest
from app.schemas.room import RoomCreate
from app.schemas.user import UserCreate
from app.schemas.vault import VaultCreateWithUserID
from app.services.dweller_service import dweller_service
from app.services.training_service import training_service
from app.tests.factory.dwellers import create_random_common_dweller
from app.tests.factory.rooms import create_fake_room
from app.tests.factory.users import create_fake_user
from app.tests.factory.vaults import create_fake_vault
from app.utils.exceptions import ResourceNotFoundException, ValidationException
from app.utils.time import utcnow

STORED_APPEARANCE = {
    "race": "ghoul",
    "faction": "vault_dweller",
    "state_of_being": "sane",
    "progression": 12,
    "legacy_detail": "scar",
}


@pytest.fixture
async def dweller(async_session: AsyncSession) -> Dweller:
    user = await crud.user.create(async_session, obj_in=UserCreate(**create_fake_user()))
    vault = await crud.vault.create(async_session, obj_in=VaultCreateWithUserID(**create_fake_vault(), user_id=user.id))
    payload = create_random_common_dweller() | {"vault_id": vault.id, "visual_attributes": STORED_APPEARANCE}
    resident = await crud.dweller.create(async_session, obj_in=DwellerCreate(**payload))
    await async_session.refresh(resident, ["vault"])
    return resident


async def test_player_appearance_edit_preserves_omitted_keys(async_session: AsyncSession, dweller: Dweller) -> None:
    request = DwellerUpdateRequest.model_validate({"visual_attributes": {"hair_color": "black"}})
    await dweller_service.update_player_dweller(async_session, dweller.id, request, user_id=dweller.vault.user_id)

    await async_session.refresh(dweller)
    assert dweller.visual_attributes == STORED_APPEARANCE | {"hair_color": "black"}


async def test_player_appearance_edit_rejects_progression(async_session: AsyncSession, dweller: Dweller) -> None:
    request = DwellerUpdateRequest.model_validate({"visual_attributes": {"progression": 0}})
    with pytest.raises(ValidationException):
        await dweller_service.update_player_dweller(async_session, dweller.id, request, user_id=dweller.vault.user_id)

    await async_session.refresh(dweller)
    assert dweller.visual_attributes == STORED_APPEARANCE


async def test_player_appearance_edit_rejects_system_written_fields_from_an_in_process_payload(
    async_session: AsyncSession, dweller: Dweller
) -> None:
    """DwellerUpdate/dict callers carry game state too; progression must not ride in that way either."""
    level, experience = dweller.level, dweller.experience
    with pytest.raises(ValidationException, match="system-written"):
        await dweller_service.update_player_dweller(
            async_session,
            dweller.id,
            {"level": 42, "experience": 999, "visual_attributes": {"hair_color": "black"}},
            user_id=dweller.vault.user_id,
        )

    await async_session.refresh(dweller)
    assert (dweller.level, dweller.experience) == (level, experience)
    assert dweller.visual_attributes == STORED_APPEARANCE


@pytest.mark.parametrize("visual_attributes", [None, []])
async def test_player_appearance_edit_rejects_non_objects(
    async_session: AsyncSession, dweller: Dweller, visual_attributes: list | None
) -> None:
    with pytest.raises(ValidationException):
        await dweller_service.update_player_dweller(
            async_session, dweller.id, {"visual_attributes": visual_attributes}, user_id=dweller.vault.user_id
        )

    await async_session.refresh(dweller)
    assert dweller.visual_attributes == STORED_APPEARANCE


async def test_player_race_switch_drops_stale_identity_and_keeps_progression(
    async_session: AsyncSession, dweller: Dweller
) -> None:
    request = DwellerUpdateRequest.model_validate({"visual_attributes": {"race": "synth", "state_of_being": "gen_3"}})
    await dweller_service.update_player_dweller(async_session, dweller.id, request, user_id=dweller.vault.user_id)

    await async_session.refresh(dweller)
    assert dweller.visual_attributes == {
        "race": "synth",
        "state_of_being": "gen_3",
        "progression": 12,
        "legacy_detail": "scar",
    }


async def test_player_race_switch_drops_orphaned_state(async_session: AsyncSession, dweller: Dweller) -> None:
    request = DwellerUpdateRequest.model_validate({"visual_attributes": {"race": "synth"}})
    await dweller_service.update_player_dweller(async_session, dweller.id, request, user_id=dweller.vault.user_id)

    await async_session.refresh(dweller)
    assert dweller.visual_attributes == {"race": "synth", "progression": 12, "legacy_detail": "scar"}


async def test_player_rejects_faction_invalid_for_stored_race(async_session: AsyncSession, dweller: Dweller) -> None:
    request = DwellerUpdateRequest.model_validate({"visual_attributes": {"faction": "the_institute"}})
    with pytest.raises(ValidationException):
        await dweller_service.update_player_dweller(async_session, dweller.id, request, user_id=dweller.vault.user_id)

    await async_session.refresh(dweller)
    assert dweller.visual_attributes == STORED_APPEARANCE


async def test_player_persists_schema_normalized_values(async_session: AsyncSession, dweller: Dweller) -> None:
    await dweller_service.update_player_dweller(
        async_session,
        dweller.id,
        {"visual_attributes": {"hair_color": ["black"], "distinguishing_features": ["scar"]}},
        user_id=dweller.vault.user_id,
    )

    await async_session.refresh(dweller)
    assert dweller.visual_attributes["hair_color"] == "black"
    assert dweller.visual_attributes["distinguishing_features"] == ["scar"]
    assert dweller.visual_attributes["progression"] == 12


async def test_player_appearance_edit_keeps_ageless_vitals(async_session: AsyncSession, dweller: Dweller) -> None:
    dweller.radiation = 30
    dweller.radaway = 2
    async_session.add(dweller)
    await async_session.commit()

    await dweller_service.update_player_dweller(
        async_session, dweller.id, {"visual_attributes": {"hair_color": "black"}}, user_id=dweller.vault.user_id
    )

    await async_session.refresh(dweller)
    assert dweller.radiation == 30
    assert dweller.radaway == 2


async def _trainee(
    async_session: AsyncSession, vault, visual_attributes: dict | None = None
) -> tuple[Dweller, Room, Training]:
    """Put a dweller in a real ACTIVE session so a room change has something to cancel."""
    room_data = create_fake_room() | {
        "name": "Weight room",
        "category": RoomTypeEnum.TRAINING,
        "ability": SPECIALEnum.ENDURANCE,
    }
    room = await crud.room.create(async_session, RoomCreate(**room_data, vault_id=vault.id))
    payload = create_random_common_dweller() | {
        "vault_id": vault.id,
        "visual_attributes": dict(visual_attributes or STORED_APPEARANCE),
    }
    dweller = await crud.dweller.create(async_session, obj_in=DwellerCreate(**payload))
    training = await training_service.start_training(async_session, dweller.id, room.id)
    for row in (dweller, room, training):
        await async_session.refresh(row)
    assert (dweller.status, dweller.room_id) == (DwellerStatusEnum.TRAINING, room.id)
    assert training.status == TrainingStatus.ACTIVE
    return dweller, room, training


async def _assert_training_untouched(
    async_session: AsyncSession, dweller: Dweller, room: Room, training: Training, attributes: dict, stamp
) -> None:
    """Reload every row the failed edit could have written and compare against the snapshot."""
    for row in (dweller, room, training):
        await async_session.refresh(row)
    assert training.status == TrainingStatus.ACTIVE
    assert training.completed_at is None
    assert (dweller.status, dweller.room_id) == (DwellerStatusEnum.TRAINING, room.id)
    assert dweller.visual_attributes == attributes
    assert room.updated_at == stamp
    # A fresh query, not the identity map: the session must not be holding a cancelled-but-uncommitted row.
    active = await training_crud.training.get_active_by_dweller(async_session, dweller.id)
    assert active is not None
    assert active.id == training.id


async def test_failed_appearance_edit_rolls_back_staged_training_cancel(
    async_session: AsyncSession, db_connection: AsyncConnection, vault
) -> None:
    """The cancel is flushed before the dweller write; failing that write must leave both untouched."""
    dweller, room, training = await _trainee(async_session, vault)
    attributes = dict(dweller.visual_attributes or {})
    stamp = room.updated_at
    writes: list[str] = []

    def fail_second_dweller_write(_conn, _cursor, statement, _params, _context, _many):
        words = statement.split()
        if len(words) < 2 or words[0].upper() != "UPDATE":
            return
        table = words[1].strip('"')
        if table not in (Dweller.__tablename__, Training.__tablename__):
            return
        writes.append(table)
        if writes.count(Dweller.__tablename__) == 2:
            assert Training.__tablename__ in writes, "the staged cancellation must flush before the dweller write"
            raise RuntimeError("injected dweller write failure")

    request = DwellerUpdateRequest.model_validate({"visual_attributes": {"hair_color": "black"}, "room_id": None})
    event.listen(db_connection.sync_connection, "before_cursor_execute", fail_second_dweller_write)
    try:
        with pytest.raises(RuntimeError, match="injected dweller write failure"):
            await dweller_service.update_player_dweller(async_session, dweller.id, request, user_id=vault.user_id)
    finally:
        event.remove(db_connection.sync_connection, "before_cursor_execute", fail_second_dweller_write)

    assert Training.__tablename__ in writes, "precondition: the training cancellation was staged"
    await async_session.rollback()
    await _assert_training_untouched(async_session, dweller, room, training, attributes, stamp)


async def test_failed_appearance_edit_rolls_back_staged_arena_cleanup(
    async_session: AsyncSession, db_connection: AsyncConnection, vault
) -> None:
    """Arena slot cleanup is staged before the dweller write; failing the write must keep the fighter."""
    room_data = create_fake_room() | {
        "name": "Arena",
        "category": RoomTypeEnum.ARENA,
        "ability": SPECIALEnum.AGILITY,
    }
    room = await crud.room.create(async_session, RoomCreate(**room_data, vault_id=vault.id))
    room_id = room.id
    payload = create_random_common_dweller() | {
        "vault_id": vault.id,
        "visual_attributes": dict(STORED_APPEARANCE),
    }
    dweller = await crud.dweller.create(async_session, obj_in=DwellerCreate(**payload))
    dweller.room_id = room_id
    dweller.status = DwellerStatusEnum.FIGHTING
    started = utcnow()
    async_session.add(dweller)
    async_session.add(ArenaState(room_id=room_id, fighter_a_id=dweller.id, fight_started_at=started))
    await async_session.commit()
    attributes = dict(dweller.visual_attributes or {})
    dweller_writes = 0

    def fail_second_dweller_write(_conn, _cursor, statement, _params, _context, _many):
        nonlocal dweller_writes
        words = statement.split()
        if len(words) < 2 or words[0].upper() != "UPDATE" or words[1].strip('"') != Dweller.__tablename__:
            return
        dweller_writes += 1
        if dweller_writes == 2:
            raise RuntimeError("injected dweller write failure")

    request = DwellerUpdateRequest.model_validate({"visual_attributes": {"hair_color": "black"}, "room_id": None})
    event.listen(db_connection.sync_connection, "before_cursor_execute", fail_second_dweller_write)
    try:
        with pytest.raises(RuntimeError, match="injected dweller write failure"):
            await dweller_service.update_player_dweller(async_session, dweller.id, request, user_id=vault.user_id)
    finally:
        event.remove(db_connection.sync_connection, "before_cursor_execute", fail_second_dweller_write)

    await async_session.rollback()
    await async_session.refresh(dweller)
    state = await async_session.get(ArenaState, room_id)
    assert dweller.status == DwellerStatusEnum.FIGHTING
    assert dweller.room_id == room_id
    assert dweller.visual_attributes == attributes
    assert state is not None
    assert state.fighter_a_id == dweller.id
    assert state.fight_started_at == started


async def test_appearance_edit_with_unassignment_cancels_training_and_commits(
    async_session: AsyncSession, vault
) -> None:
    """Positive control: the same composition must land both writes when nothing fails."""
    dweller, room, training = await _trainee(async_session, vault)
    attributes = dict(dweller.visual_attributes or {})

    await dweller_service.update_player_dweller(
        async_session,
        dweller.id,
        {"visual_attributes": {"hair_color": "black"}, "room_id": None},
        user_id=vault.user_id,
    )

    await async_session.refresh(dweller)
    await async_session.refresh(training)
    assert training.status == TrainingStatus.CANCELLED
    assert training.completed_at is not None
    assert (dweller.status, dweller.room_id) == (DwellerStatusEnum.IDLE, None)
    assert dweller.visual_attributes == attributes | {"hair_color": "black"}
    assert (dweller.visual_attributes or {}).get("progression") == 12
    assert await training_crud.training.get_active_by_dweller(async_session, dweller.id) is None


async def test_room_move_rejected_after_cancel_preserves_session_and_room(async_session: AsyncSession, vault) -> None:
    """A move to a room that no longer exists fails after the cancel was staged; nothing may survive."""
    dweller, room, training = await _trainee(async_session, vault)
    attributes = dict(dweller.visual_attributes or {})
    stamp = room.updated_at

    with pytest.raises(ResourceNotFoundException):
        await dweller_service.update_dweller(async_session, dweller.id, {"room_id": uuid4()})

    await async_session.rollback()
    await _assert_training_untouched(async_session, dweller, room, training, attributes, stamp)


async def test_player_rejection_before_the_move_leaves_the_session_alone(async_session: AsyncSession, vault) -> None:
    """An identity the stored race cannot carry is rejected before any write, with no partial mutation."""
    dweller, room, training = await _trainee(async_session, vault)
    attributes = dict(dweller.visual_attributes or {})
    stamp = room.updated_at
    request = DwellerUpdateRequest.model_validate({"visual_attributes": {"faction": "the_institute"}, "room_id": None})

    with pytest.raises(ValidationException, match="not valid for race"):
        await dweller_service.update_player_dweller(async_session, dweller.id, request, user_id=vault.user_id)

    await async_session.rollback()
    await _assert_training_untouched(async_session, dweller, room, training, attributes, stamp)


async def test_race_changed_before_the_lock_rolls_back_the_move(
    async_session: AsyncSession, vault, monkeypatch
) -> None:
    """A promotion landing between the pre-check and the lock makes the merged identity invalid late."""
    dweller, room, training = await _trainee(
        async_session, vault, {"race": "human", "faction": "vault_dweller", "progression": 4}
    )
    attributes = dict(dweller.visual_attributes or {})
    stamp = room.updated_at
    real_get_for_update = crud.dweller.get_for_update
    calls = {"count": 0}

    async def promotion_wins_before_lock(session, dweller_id, *args, **kwargs):
        calls["count"] += 1
        if calls["count"] == 2:
            # The race ladder promotes the row after the pre-check read and before the merge lock.
            await session.execute(
                update(Dweller)
                .where(Dweller.id == dweller_id)
                .values(visual_attributes={"race": "super_mutant", "faction": "vault_dweller", "progression": 4})
            )
        return await real_get_for_update(session, dweller_id, *args, **kwargs)

    monkeypatch.setattr(crud.dweller, "get_for_update", promotion_wins_before_lock)
    request = DwellerUpdateRequest.model_validate({"visual_attributes": {"faction": "vault_dweller"}, "room_id": None})

    with pytest.raises(ValidationException, match="not valid for race"):
        await dweller_service.update_player_dweller(async_session, dweller.id, request, user_id=vault.user_id)
    assert calls["count"] == 2, "the late validation must run under the lock, after the staged cancel"

    await async_session.rollback()
    await _assert_training_untouched(async_session, dweller, room, training, attributes, stamp)
