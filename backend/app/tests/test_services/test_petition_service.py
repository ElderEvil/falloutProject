"""Petition derivation, ranking and rulings against the in-memory schema."""

from datetime import timedelta
from unittest.mock import patch
from uuid import UUID, uuid4

import pytest
from sqlalchemy import event, text
from sqlalchemy.exc import IntegrityError
from sqlmodel import select, update
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import (
    AgeGroupEnum,
    DwellerStatusEnum,
    GenderEnum,
    NotificationType,
    RarityEnum,
    RelationshipTypeEnum,
    RoomTypeEnum,
    SPECIALEnum,
    TrainingStatus,
)
from app.core.game_config import game_config
from app.crud.relationship import relationship_crud
from app.models.notification import Notification
from app.models.relationship import Relationship
from app.models.vault import Vault
from app.options.petitions import CASE_CAPACITY_BASE, CASE_COOLDOWN_HOURS, RECONCILE_AFFINITY, RECONCILE_CAPS
from app.schemas.dweller import DwellerCreate
from app.schemas.room import RoomCreate
from app.services.game_loop_service import game_loop_service
from app.services.game_tick.family_tick import notify_open_petition
from app.services.petition_service import petition_service
from app.services.training_service import training_service
from app.services.vault_service import vault_service
from app.utils.exceptions import (
    InsufficientResourcesException,
    ResourceConflictException,
    ResourceNotFoundException,
    ValidationException,
)
from app.utils.time import utcnow

FIRST = UUID("00000000-0000-4000-8000-000000000001")
SECOND = UUID("00000000-0000-4000-8000-000000000002")


async def _adult(session, vault, first_name: str, *, happiness: int = 50):
    return await crud.dweller.create(
        session,
        DwellerCreate(
            first_name=first_name,
            last_name="Tester",
            gender=GenderEnum.FEMALE,
            rarity=RarityEnum.COMMON,
            age_group=AgeGroupEnum.ADULT,
            birth_date=utcnow(),
            happiness=happiness,
            vault_id=vault.id,
        ),
    )


async def _training_room(session, vault, name: str = "Weight room"):
    return await crud.room.create(
        session,
        RoomCreate(
            name=name,
            category=RoomTypeEnum.TRAINING,
            ability=SPECIALEnum.ENDURANCE,
            base_cost=100,
            incremental_cost=50,
            t2_upgrade_cost=500,
            t3_upgrade_cost=1500,
            capacity=4,
            output=1,
            size_min=1,
            size_max=3,
            size=3,
            vault_id=vault.id,
        ),
    )


async def _pair(session, first, second, *, affinity: int, room=None, last_ruled_at=None, pair_id=None):
    for dweller in (first, second):
        if room is not None:
            dweller.room_id = room.id
        session.add(dweller)
    pair = Relationship(
        **({} if pair_id is None else {"id": pair_id}),
        dweller_1_id=first.id,
        dweller_2_id=second.id,
        affinity=affinity,
        last_ruled_at=last_ruled_at,
    )
    session.add(pair)
    await session.commit()
    return pair


async def test_no_tension_pair_means_no_case(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    await _pair(async_session, first, second, affinity=0, room=room)

    assert await petition_service.get_open_cases(async_session, vault.id, limit=1) == []


async def test_pair_apart_or_dead_is_not_eligible(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    await _pair(async_session, first, second, affinity=-60)

    assert await petition_service.get_open_cases(async_session, vault.id, limit=1) == [], "no shared room"

    first.room_id = room.id
    second.room_id = room.id
    first.is_dead = True
    async_session.add_all([first, second])
    await async_session.commit()
    assert await petition_service.get_open_cases(async_session, vault.id, limit=1) == [], (
        "a dead dweller cannot petition"
    )


async def test_ruling_cooldown_hides_the_case(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    pair = await _pair(async_session, first, second, affinity=-60, room=room, last_ruled_at=utcnow())

    assert await petition_service.get_open_cases(async_session, vault.id, limit=1) == [], "inside the cooldown"

    pair.last_ruled_at = utcnow() - timedelta(hours=CASE_COOLDOWN_HOURS + 1)
    async_session.add(pair)
    await async_session.commit()
    assert await petition_service.get_open_cases(async_session, vault.id, limit=1) != []


async def test_ranking_is_tier_then_affinity_then_id(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    dwellers = [await _adult(async_session, vault, name) for name in ("Ada", "Bea", "Cid", "Dee", "Eve", "Fay")]
    friction = await _pair(async_session, dwellers[0], dwellers[1], affinity=-10, room=room)
    rivalry = await _pair(async_session, dwellers[2], dwellers[3], affinity=-60, room=room)
    feud = await _pair(async_session, dwellers[4], dwellers[5], affinity=-90, room=room)

    case = next(iter(await petition_service.get_open_cases(async_session, vault.id, limit=1)))
    assert case is not None
    assert case.relationship_id == feud.id, "feud beats rivalry and friction"

    feud.affinity = -5
    rivalry.affinity = -20
    friction.affinity = -10
    async_session.add_all([feud, rivalry, friction])
    await async_session.commit()

    case = next(iter(await petition_service.get_open_cases(async_session, vault.id, limit=1)))
    assert case is not None
    assert case.relationship_id == rivalry.id, "equal tiers tie-break on affinity"

    feud.affinity = -20
    fire = Relationship(
        id=FIRST,
        dweller_1_id=dwellers[0].id,
        dweller_2_id=dwellers[2].id,
        affinity=-20,
    )
    async_session.add_all([feud, fire])
    await async_session.commit()

    case = next(iter(await petition_service.get_open_cases(async_session, vault.id, limit=1)))
    assert case is not None
    assert case.relationship_id == FIRST, "equal rank falls back to id order"


async def test_separate_unassigns_the_subject_and_cancels_training(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    requester = await _adult(async_session, vault, "Ada", happiness=20)
    subject = await _adult(async_session, vault, "Bea", happiness=80)
    pair = await _pair(async_session, requester, subject, affinity=-60, room=room)
    training = await training_service.start_training(async_session, subject.id, room.id)
    caps_before = vault.bottle_caps

    case = next(iter(await petition_service.get_open_cases(async_session, vault.id, limit=1)))
    assert case is not None
    assert (case.requester_id, case.subject_id) == (requester.id, subject.id)

    ruling = await petition_service.rule(async_session, vault.id, pair.id, "separate")

    await async_session.refresh(subject)
    await async_session.refresh(training)
    await async_session.refresh(pair)
    await async_session.refresh(vault)
    assert ruling.caps_spent == 0
    assert subject.room_id is None
    assert subject.status == DwellerStatusEnum.IDLE
    assert training.status == TrainingStatus.CANCELLED
    assert vault.bottle_caps == caps_before
    assert pair.last_ruling == "separate"
    assert pair.last_ruled_at is not None


async def test_reconcile_charges_caps_and_raises_affinity(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    pair = await _pair(async_session, first, second, affinity=-60, room=room)
    caps_before = vault.bottle_caps

    ruling = await petition_service.rule(async_session, vault.id, pair.id, "reconcile")

    await async_session.refresh(pair)
    await async_session.refresh(vault)
    assert ruling.option_key == "reconcile"
    assert ruling.caps_spent == RECONCILE_CAPS
    assert vault.bottle_caps == caps_before - RECONCILE_CAPS
    assert pair.affinity == -60 + RECONCILE_AFFINITY
    assert pair.last_ruling == "reconcile"


async def test_second_ruling_of_the_same_case_is_refused_and_charged_once(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    pair = await _pair(async_session, first, second, affinity=-60, room=room)
    caps_before = vault.bottle_caps

    await petition_service.rule(async_session, vault.id, pair.id, "reconcile")
    with pytest.raises(ResourceConflictException):
        await petition_service.rule(async_session, vault.id, pair.id, "reconcile")

    await async_session.rollback()
    await async_session.refresh(vault)
    await async_session.refresh(pair)
    assert vault.bottle_caps == caps_before - RECONCILE_CAPS, "charged once"
    assert pair.affinity == -60 + RECONCILE_AFFINITY
    assert pair.last_ruling == "reconcile"


async def test_sequential_reconciles_debit_the_locked_balance(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    first_pair = await _pair(async_session, first, second, affinity=-90, room=room)
    vault.bottle_caps = 600
    async_session.add(vault)
    await async_session.commit()
    # Another writer's committed balance the access dependency's identity-map copy never saw.
    await async_session.execute(
        update(Vault).where(Vault.id == vault.id).values(bottle_caps=400).execution_options(synchronize_session=False)
    )

    await petition_service.rule(async_session, vault.id, first_pair.id, "reconcile")
    third, fourth = await _adult(async_session, vault, "Cid"), await _adult(async_session, vault, "Dee")
    second_pair = await _pair(async_session, third, fourth, affinity=-90, room=room)
    await petition_service.rule(async_session, vault.id, second_pair.id, "reconcile")

    # The stale copy (600) would leave 550 after the first ruling and 500 after the second.
    await async_session.refresh(vault)
    assert vault.bottle_caps == 400 - 2 * RECONCILE_CAPS, "each ruling debited the locked balance, not the stale copy"


async def test_short_caps_leave_no_partial_write(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    pair = await _pair(async_session, first, second, affinity=-60, room=room)
    vault.bottle_caps = 10
    async_session.add(vault)
    await async_session.commit()

    with pytest.raises(InsufficientResourcesException):
        await petition_service.rule(async_session, vault.id, pair.id, "reconcile")

    await async_session.rollback()
    await async_session.refresh(pair)
    await async_session.refresh(vault)
    assert pair.affinity == -60
    assert pair.last_ruled_at is None
    assert pair.last_ruling is None
    assert vault.bottle_caps == 10


async def test_commit_failure_rolls_back_staged_caps_and_affinity(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    pair = await _pair(async_session, first, second, affinity=-60, room=room)
    caps_before = vault.bottle_caps
    # Caps and affinity flush first; the ruling's own update fails the final flush for real.
    await async_session.execute(
        text(
            """
            CREATE TRIGGER reject_reconcile_ruling BEFORE UPDATE ON relationship
            WHEN NEW.last_ruling = 'reconcile'
            BEGIN SELECT RAISE(ABORT, 'late ruling failure'); END
            """
        )
    )
    await async_session.commit()

    with pytest.raises(IntegrityError, match="late ruling failure"):
        await petition_service.rule(async_session, vault.id, pair.id, "reconcile")

    await async_session.rollback()
    await async_session.refresh(vault)
    await async_session.refresh(pair)
    assert vault.bottle_caps == caps_before
    assert pair.affinity == -60
    assert (pair.last_ruled_at, pair.last_ruling) == (None, None)
    await async_session.execute(text("DROP TRIGGER reject_reconcile_ruling"))
    await async_session.commit()


async def test_commit_failure_rolls_back_staged_neglect(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    pair = await _pair(async_session, first, second, affinity=-60, room=room)
    # One tick from the decay, so the pass writes the counter, the affinity and the rivalry bios.
    pair.neglected_ticks = game_config.relationship.petition_grace_ticks
    async_session.add(pair)
    await async_session.commit()
    bios_before = [first.bio_entries, second.bio_entries]

    await async_session.execute(
        text(
            """
            CREATE TRIGGER reject_neglect_tick BEFORE UPDATE ON relationship
            WHEN NEW.neglected_ticks > OLD.neglected_ticks
            BEGIN SELECT RAISE(ABORT, 'late neglect failure'); END
            """
        )
    )
    await async_session.commit()

    with pytest.raises(IntegrityError, match="late neglect failure"):
        await petition_service.tick_neglect(async_session, vault)

    await async_session.rollback()
    await async_session.refresh(pair)
    await async_session.refresh(first)
    await async_session.refresh(second)
    assert (pair.neglected_ticks, pair.affinity) == (game_config.relationship.petition_grace_ticks, -60)
    assert pair.relationship_type == RelationshipTypeEnum.ACQUAINTANCE
    assert [first.bio_entries, second.bio_entries] == bios_before, "the rivalry bios rolled back with the tick"
    await async_session.execute(text("DROP TRIGGER reject_neglect_tick"))
    await async_session.commit()


async def test_stale_wrong_vault_and_unknown_option_are_refused(async_session, vault, user_with_vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    pair = await _pair(async_session, first, second, affinity=-60, room=room)

    with pytest.raises(ValidationException):
        await petition_service.rule(async_session, vault.id, pair.id, "banish")

    with pytest.raises(ResourceNotFoundException):
        await petition_service.rule(async_session, vault.id, uuid4(), "separate")

    _other_user, other_vault = user_with_vault
    with pytest.raises(ResourceNotFoundException):
        await petition_service.rule(async_session, other_vault.id, pair.id, "separate")

    pair.affinity = 0
    async_session.add(pair)
    await async_session.commit()
    with pytest.raises(ResourceConflictException):
        await petition_service.rule(async_session, vault.id, pair.id, "separate")


async def test_tick_writes_one_notification_per_cooldown(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    await _pair(async_session, first, second, affinity=-90, room=room)

    async def _count() -> int:
        rows = await async_session.execute(
            select(Notification).where(
                Notification.vault_id == vault.id,
                Notification.notification_type == NotificationType.PETITION_OPENED.value,
            )
        )
        return len(rows.scalars().all())

    assert await notify_open_petition(async_session, vault.id) is True
    await async_session.commit()
    assert await _count() == 1

    assert await notify_open_petition(async_session, vault.id) is False, "repeat tick inside the cooldown"
    await async_session.commit()
    assert await _count() == 1

    stale = (await async_session.execute(select(Notification).where(Notification.vault_id == vault.id))).scalars().one()
    stale.created_at = utcnow() - timedelta(hours=CASE_COOLDOWN_HOURS + 1)
    async_session.add(stale)
    await async_session.commit()

    assert await notify_open_petition(async_session, vault.id) is True
    await async_session.commit()
    assert await _count() == 2


async def test_quiet_tick_notifies_once_the_cooldown_lapses(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    pair = await _pair(async_session, first, second, affinity=-60, room=room, last_ruled_at=utcnow())

    async def _notified() -> int:
        rows = await async_session.execute(
            select(Notification).where(
                Notification.vault_id == vault.id,
                Notification.notification_type == NotificationType.PETITION_OPENED.value,
            )
        )
        return len(rows.scalars().all())

    assert (await game_loop_service._update_room_relationships(async_session, vault.id))["relationships_updated"] == 0
    assert await _notified() == 0, "inside the cooldown"

    pair.last_ruled_at = utcnow() - timedelta(hours=CASE_COOLDOWN_HOURS + 1)
    async_session.add(pair)
    await async_session.commit()

    assert (await game_loop_service._update_room_relationships(async_session, vault.id))["relationships_updated"] == 0
    assert await _notified() == 1


async def test_tick_builds_the_board_from_the_roster_it_already_loaded(async_session, vault) -> None:
    """Notify and neglect reuse the tick's dwellers; only neglect re-reads the pairs, after its vault lock."""
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    await _pair(async_session, first, second, affinity=-90, room=room)

    with (
        patch.object(crud.dweller, "get_by_ids_in_vault", wraps=crud.dweller.get_by_ids_in_vault) as dweller_lookup,
        patch.object(relationship_crud, "get_by_vault", wraps=relationship_crud.get_by_vault) as pair_lookup,
    ):
        stats = await game_loop_service._update_room_relationships(async_session, vault.id)

    assert stats["neglect"]["ignored"] == 1
    notified = await async_session.execute(
        select(Notification).where(Notification.notification_type == NotificationType.PETITION_OPENED.value)
    )
    assert len(notified.scalars().all()) == 1
    assert dweller_lookup.await_count == 0
    assert pair_lookup.await_count == 1


async def test_limit_truncates_the_ranked_board(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    dwellers = [await _adult(async_session, vault, name) for name in ("Ada", "Bea", "Cid", "Dee")]
    friction = await _pair(async_session, dwellers[0], dwellers[1], affinity=-10, room=room)
    feud = await _pair(async_session, dwellers[2], dwellers[3], affinity=-90, room=room)

    def ids(cases):
        return [case.relationship_id for case in cases]

    assert ids(await petition_service.get_open_cases(async_session, vault.id, limit=1)) == [feud.id]
    assert ids(await petition_service.get_open_cases(async_session, vault.id, limit=2)) == [feud.id, friction.id]
    assert await petition_service.get_open_cases(async_session, vault.id, limit=0) == []


async def test_a_pair_off_the_board_cannot_be_ruled(async_session, vault) -> None:
    """The board is capacity-bounded, so a pair it does not render has no case to rule."""
    room = await _training_room(async_session, vault)
    room_id = room.id
    dwellers = [await _adult(async_session, vault, name) for name in ("Ada", "Bea", "Cid", "Dee")]
    await _pair(async_session, dwellers[0], dwellers[1], affinity=-90, room=room)
    off_board = await _pair(async_session, dwellers[2], dwellers[3], affinity=-10, room=room)
    caps_before = vault.bottle_caps

    board = await petition_service.get_open_cases(async_session, vault.id, limit=CASE_CAPACITY_BASE)
    assert off_board.id not in {case.relationship_id for case in board}, "a vacant chair renders the feud only"

    for option_key in ("reconcile", "separate"):
        with pytest.raises(ResourceConflictException):
            await petition_service.rule(async_session, vault.id, off_board.id, option_key)

    await async_session.rollback()
    await async_session.refresh(vault)
    await async_session.refresh(dwellers[3])
    assert vault.bottle_caps == caps_before, "no caps spent on a petition that is not on the board"
    assert dwellers[3].room_id == room_id, "the subject keeps its posting"


async def test_neglect_locks_the_vault_before_it_reads_the_board(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    await _pair(async_session, first, second, affinity=-90, room=room)

    statements: list[str] = []
    connection = await async_session.connection()

    def record(_conn, _cursor, statement, _parameters, _context, _executemany):
        statements.append(statement.lower())

    event.listen(connection.sync_connection, "before_cursor_execute", record)
    try:
        await petition_service.tick_neglect(async_session, vault)
    finally:
        event.remove(connection.sync_connection, "before_cursor_execute", record)

    def first_from(table: str) -> int:
        return next(index for index, statement in enumerate(statements) if f"from {table}" in statement)

    assert first_from("vault") < first_from("relationship"), (
        "the vault row lock is taken before the board is read, so a committed ruling cannot be overwritten"
    )


async def test_neglect_leaves_the_commit_to_the_caller(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    pair = await _pair(async_session, first, second, affinity=-90, room=room)
    grace = game_config.relationship.petition_grace_ticks
    decay = game_config.relationship.neglected_case_affinity_decay

    for _ in range(grace + 1):
        await petition_service.tick_neglect(async_session, vault, commit=False)

    await async_session.flush()
    staged = (
        await async_session.execute(
            select(Relationship.neglected_ticks, Relationship.affinity).where(Relationship.id == pair.id)
        )
    ).one()
    assert tuple(staged) == (grace + 1, -90 - decay), "written inside the caller's transaction"

    await async_session.rollback()
    await async_session.refresh(pair)
    assert (pair.neglected_ticks, pair.affinity) == (0, -90), "nothing committed before the caller"


async def test_neglect_holds_through_the_grace_then_decays(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    pair = await _pair(async_session, first, second, affinity=-90, room=room)
    grace = game_config.relationship.petition_grace_ticks

    for tick in range(1, grace + 1):
        stats = await petition_service.tick_neglect(async_session, vault)
        await async_session.refresh(pair)
        assert (stats["ignored"], stats["soured"], stats["cleared"]) == (1, 0, 0)
        assert (pair.neglected_ticks, pair.affinity) == (tick, -90), "grace holds"

    stats = await petition_service.tick_neglect(async_session, vault)
    await async_session.refresh(pair)
    assert stats["soured"] == 1
    assert pair.neglected_ticks == grace + 1
    assert pair.affinity == -90 - game_config.relationship.neglected_case_affinity_decay, "decay starts at grace+1"

    case = next(iter(await petition_service.get_open_cases(async_session, vault.id, limit=1)))
    assert case.neglected_ticks == grace + 1, "the board carries the counter"


async def test_ruling_clears_the_counter(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    pair = await _pair(async_session, first, second, affinity=-90, room=room)
    await petition_service.tick_neglect(async_session, vault)
    await petition_service.tick_neglect(async_session, vault)

    await petition_service.rule(async_session, vault.id, pair.id, "separate")

    stats = await petition_service.tick_neglect(async_session, vault)
    await async_session.refresh(pair)
    assert (stats["ignored"], stats["cleared"]) == (0, 1)
    assert pair.neglected_ticks == 0


async def test_a_pair_that_heals_above_zero_is_cleared(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    pair = await _pair(async_session, first, second, affinity=-60, room=room)
    await petition_service.tick_neglect(async_session, vault)
    await petition_service.tick_neglect(async_session, vault)

    pair.affinity = 0
    async_session.add(pair)
    await async_session.commit()

    stats = await petition_service.tick_neglect(async_session, vault)
    await async_session.refresh(pair)
    assert (stats["ignored"], stats["cleared"]) == (0, 1)
    assert pair.neglected_ticks == 0


async def test_a_worse_pair_displaces_the_count_and_the_grace_restarts(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    dwellers = [await _adult(async_session, vault, name) for name in ("Ada", "Bea", "Cid", "Dee")]
    mild = await _pair(async_session, dwellers[0], dwellers[1], affinity=-60, room=room)
    await petition_service.tick_neglect(async_session, vault)
    await petition_service.tick_neglect(async_session, vault)
    await async_session.refresh(mild)
    assert mild.neglected_ticks == 2

    severe = await _pair(async_session, dwellers[2], dwellers[3], affinity=-90, room=room)
    stats = await petition_service.tick_neglect(async_session, vault)
    await async_session.refresh(mild)
    await async_session.refresh(severe)
    assert (stats["ignored"], stats["soured"], stats["cleared"]) == (1, 0, 1), "capacity is 1 with a vacant chair"
    assert (mild.neglected_ticks, severe.neglected_ticks) == (0, 1), "the displaced pair starts over"


async def test_a_vault_with_nothing_tense_writes_nothing(async_session, vault) -> None:
    room = await _training_room(async_session, vault)
    first, second = await _adult(async_session, vault, "Ada"), await _adult(async_session, vault, "Bea")
    await _pair(async_session, first, second, affinity=0, room=room)

    writes: list[str] = []
    connection = await async_session.connection()

    def record(_conn, _cursor, statement, _parameters, _context, _executemany):
        if statement.split(maxsplit=1)[0].upper() in {"UPDATE", "INSERT", "DELETE"}:
            writes.append(statement)

    event.listen(connection.sync_connection, "before_cursor_execute", record)
    try:
        stats = await petition_service.tick_neglect(async_session, vault)
    finally:
        event.remove(connection.sync_connection, "before_cursor_execute", record)

    assert (stats["ignored"], stats["soured"], stats["cleared"]) == (0, 0, 0)
    assert writes == []
