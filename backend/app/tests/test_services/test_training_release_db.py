"""Database-backed checks for releasing training sessions on re-posting.

The mock tests in ``test_dweller_assignment_service`` prove which calls are made; these prove what
the database ends up holding, which is where the ghost-session bug lived.
"""

from __future__ import annotations

from unittest.mock import patch

from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import (
    AgeGroupEnum,
    DwellerStatusEnum,
    GenderEnum,
    RarityEnum,
    RoomTypeEnum,
    SPECIALEnum,
    TrainingStatus,
)
from app.crud import training as training_crud
from app.schemas.dweller import DwellerCreate, DwellerUpdate
from app.schemas.room import RoomCreate
from app.services.dweller_assignment_service import dweller_assignment_service
from app.services.training_service import training_service
from app.utils.time import utcnow

SVC = "app.services.dweller_assignment_service"


async def _create_adult(async_session: AsyncSession, vault, first_name: str = "Ada"):
    return await crud.dweller.create(
        async_session,
        DwellerCreate(
            first_name=first_name,
            last_name="Trainee",
            gender=GenderEnum.FEMALE,
            rarity=RarityEnum.COMMON,
            age_group=AgeGroupEnum.ADULT,
            birth_date=utcnow(),
            vault_id=vault.id,
        ),
    )


async def _create_room(async_session: AsyncSession, vault, name: str, category: RoomTypeEnum, ability: SPECIALEnum):
    return await crud.room.create(
        async_session,
        RoomCreate(
            name=name,
            category=category,
            ability=ability,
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


async def test_unassign_all_cancels_a_live_session_and_releases_the_dweller(async_session: AsyncSession, vault) -> None:
    dweller = await _create_adult(async_session, vault)
    room = await _create_room(async_session, vault, "Weight room", RoomTypeEnum.TRAINING, SPECIALEnum.ENDURANCE)
    training = await training_service.start_training(async_session, dweller.id, room.id)
    await async_session.refresh(dweller)
    assert dweller.status == DwellerStatusEnum.TRAINING, "precondition: the dweller is training"

    await dweller_assignment_service.unassign_all_dwellers(async_session, vault.id)

    await async_session.refresh(dweller)
    await async_session.refresh(training)
    assert training.status == TrainingStatus.CANCELLED
    assert dweller.room_id is None
    assert dweller.status == DwellerStatusEnum.IDLE
    assert await training_crud.training.get_active_by_vault(async_session, vault.id) == []


async def test_unassign_all_clears_a_session_orphaned_by_a_direct_repost(async_session: AsyncSession, vault) -> None:
    """The production bug: a dweller posted straight to CRUD left the session ACTIVE behind it."""
    ghost_owner = await _create_adult(async_session, vault, "Bea")
    bystander = await _create_adult(async_session, vault, "Cid")
    training_room = await _create_room(
        async_session, vault, "Weight room", RoomTypeEnum.TRAINING, SPECIALEnum.ENDURANCE
    )
    work_room = await _create_room(
        async_session, vault, "Power Generator", RoomTypeEnum.PRODUCTION, SPECIALEnum.STRENGTH
    )
    orphaned = await training_service.start_training(async_session, ghost_owner.id, training_room.id)

    # Bypasses the cancellation on purpose: this is the write shape that created the ghosts.
    await crud.dweller.update(
        async_session,
        ghost_owner.id,
        DwellerUpdate(room_id=work_room.id, status=DwellerStatusEnum.WORKING),
    )
    await crud.dweller.update(
        async_session,
        bystander.id,
        DwellerUpdate(room_id=work_room.id, status=DwellerStatusEnum.WORKING),
    )
    assert len(await training_crud.training.get_active_by_vault(async_session, vault.id)) == 1, "precondition: ghost"

    result = await dweller_assignment_service.unassign_all_dwellers(async_session, vault.id)

    await async_session.refresh(orphaned)
    await async_session.refresh(ghost_owner)
    await async_session.refresh(bystander)
    assert result == {"unassigned_count": 2}
    assert orphaned.status == TrainingStatus.CANCELLED
    assert ghost_owner.room_id is None
    assert bystander.room_id is None
    assert await training_crud.training.get_active_by_vault(async_session, vault.id) == []


async def test_unassign_all_survives_a_session_finished_after_the_snapshot(async_session: AsyncSession, vault) -> None:
    """A session can end between the active-session read and the lock; that must not abort the pass."""
    dweller = await _create_adult(async_session, vault)
    room = await _create_room(async_session, vault, "Weight room", RoomTypeEnum.TRAINING, SPECIALEnum.ENDURANCE)
    finished = await training_service.start_training(async_session, dweller.id, room.id)
    await training_service.cancel_training(async_session, finished.id)
    await crud.dweller.update(
        async_session, dweller.id, DwellerUpdate(room_id=room.id, status=DwellerStatusEnum.TRAINING)
    )

    with patch(
        f"{SVC}.training_crud.training.get_active_by_vault",
        return_value=[finished],
    ):
        result = await dweller_assignment_service.unassign_all_dwellers(async_session, vault.id)

    await async_session.refresh(dweller)
    assert result == {"unassigned_count": 1}
    assert dweller.room_id is None
