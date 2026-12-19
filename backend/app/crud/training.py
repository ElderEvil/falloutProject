"""CRUD operations for training."""

from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import select, update
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import ADULT_AGE_GROUPS, DwellerStatusEnum, TrainingStatus
from app.crud.base import CRUDBase
from app.models.dweller import Dweller
from app.models.training import Training
from app.schemas.training import TrainingCreate, TrainingUpdate
from app.utils.time import shift_deadline_window


class CRUDTraining(CRUDBase[Training, TrainingCreate, TrainingUpdate]):
    """CRUD operations for Training model."""

    async def get_for_update(self, db_session: AsyncSession, training_id: UUID) -> Training | None:
        """Serialize completion/cancellation and refresh cached session status."""
        result = await db_session.execute(
            select(Training)
            .where(Training.id == training_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def detach_room_history(self, db_session: AsyncSession, room_id: UUID) -> None:
        """Keep training records when their former room is demolished; caller commits."""
        await db_session.execute(update(Training).where(Training.room_id == room_id).values(room_id=None))

    async def get_active_by_dweller(
        self,
        db_session: AsyncSession,
        dweller_id: UUID,
    ) -> Training | None:
        """Get the active training session for a dweller."""
        result = await db_session.execute(
            select(Training).where(Training.dweller_id == dweller_id).where(Training.status == TrainingStatus.ACTIVE)
        )
        return result.scalar_one_or_none()

    async def get_active_by_vault(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
    ) -> list[Training]:
        """Get all active training sessions in a vault."""
        result = await db_session.execute(
            select(Training).where(Training.vault_id == vault_id).where(Training.status == TrainingStatus.ACTIVE)
        )
        return list(result.scalars().all())

    async def get_stranded_trainees(self, db_session: AsyncSession, vault_id: UUID) -> list[Dweller]:
        """Adults marked TRAINING with no active session: posted to a training room without one starting."""
        active = select(Training.dweller_id).where(Training.status == TrainingStatus.ACTIVE)
        result = await db_session.execute(
            select(Dweller).where(
                Dweller.vault_id == vault_id,
                Dweller.status == DwellerStatusEnum.TRAINING,
                Dweller.age_group.in_(ADULT_AGE_GROUPS),
                ~Dweller.is_dead,
                ~Dweller.is_deleted,
                Dweller.id.not_in(active),
            )
        )
        return list(result.scalars().all())

    async def get_active_by_room(
        self,
        db_session: AsyncSession,
        room_id: UUID,
    ) -> list[Training]:
        """Get all active training sessions in a room."""
        result = await db_session.execute(
            select(Training).where(Training.room_id == room_id).where(Training.status == TrainingStatus.ACTIVE)
        )
        return list(result.scalars().all())

    async def get_by_vault(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        status: TrainingStatus | None = None,
    ) -> list[Training]:
        """Get training sessions in a vault, optionally filtered by status."""
        query = select(Training).where(Training.vault_id == vault_id)

        if status:
            query = query.where(Training.status == status)

        result = await db_session.execute(query)
        return list(result.scalars().all())

    async def shift_completion_clocks(
        self, db_session: AsyncSession, vault_id: UUID, paused: timedelta, now: datetime
    ) -> None:
        """Defer active sessions by the paused span, so a frozen game clock cannot finish them."""
        result = await db_session.execute(
            select(Training)
            .where(Training.vault_id == vault_id, Training.status == TrainingStatus.ACTIVE)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        for session in result.scalars().all():
            session.started_at, session.estimated_completion_at = shift_deadline_window(
                session.started_at, session.estimated_completion_at, paused=paused, resumed_at=now
            )
            db_session.add(session)

    async def reassign_room_training(
        self,
        db_session: AsyncSession,
        *,
        vault_id: UUID,
        from_room_ids: list[UUID],
        to_room_id: UUID,
    ) -> int:
        """Move every training session of the source rooms into the destination room."""
        if not from_room_ids:
            return 0
        result = await db_session.execute(
            select(Training).where(Training.vault_id == vault_id, Training.room_id.in_(from_room_ids))
        )
        sessions = result.scalars().all()
        for session in sessions:
            session.room_id = to_room_id
            db_session.add(session)
        return len(sessions)

    async def get_dwellers_for_trainings(
        self,
        db_session: AsyncSession,
        training_sessions: list[Training],
    ) -> dict[UUID, Dweller]:
        """Batch-fetch dwellers for multiple training sessions, keyed by dweller_id."""
        if not training_sessions:
            return {}

        dweller_ids = {training.dweller_id for training in training_sessions}

        result = await db_session.execute(select(Dweller).where(Dweller.id.in_(dweller_ids)))
        dwellers = result.scalars().all()

        return {dweller.id: dweller for dweller in dwellers}


training = CRUDTraining(Training)
