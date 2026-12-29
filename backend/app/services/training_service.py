"""Training service for managing dweller SPECIAL stat training."""

import logging
from collections.abc import Sequence
from datetime import datetime, timedelta
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import AgeGroupEnum, DwellerStatusEnum, RoomTypeEnum, TrainingStatus
from app.core.event_bus import GameEvent, event_bus
from app.core.game_config import game_config
from app.crud import game_state_crud
from app.crud import training as training_crud
from app.crud.dweller import dweller as dweller_crud
from app.crud.room import room as room_crud
from app.crud.vault import vault as vault_crud
from app.models.base import SPECIALModel
from app.models.dweller import Dweller
from app.models.room import Room
from app.models.training import Training
from app.options.pet_modifiers import MAX_PCT_BONUS, pet_modifiers_for
from app.services.notification_service import notification_service
from app.services.room_assignment_policy import calculate_room_capacity
from app.utils.dweller_availability import DwellerAction, purposeful_action_error
from app.utils.exceptions import (
    InvalidVaultTransferException,
    ResourceConflictException,
    VaultOperationException,
    ensure_found,
)
from app.utils.time import utcnow


class TrainingService:
    async def get_active_training_for_dweller(self, db_session: AsyncSession, dweller_id: UUID) -> Training | None:
        training = await training_crud.training.get_active_by_dweller(db_session, dweller_id)
        if training is None:
            return None
        return (await self._progress_snapshots(db_session, [training]))[0]

    async def list_active_trainings_for_vault(self, db_session: AsyncSession, vault_id: UUID) -> Sequence[Training]:
        trainings = await training_crud.training.get_active_by_vault(db_session, vault_id)
        return await self._progress_snapshots(db_session, trainings)

    async def _progress_snapshots(self, db_session: AsyncSession, trainings: Sequence[Training]) -> Sequence[Training]:
        """Project elapsed time without changing tracked rows or completing a round."""
        if not trainings:
            return trainings
        state = await game_state_crud.get_by_vault_id(db_session, trainings[0].vault_id)
        if state is not None and state.is_paused:
            return trainings
        now = utcnow()
        # Validating an ORM instance also reads its lazy relationships. Only copy the scalar columns.
        return [
            Training.model_validate(row.model_dump(), update={"progress": self._elapsed_progress(row, now)})
            for row in trainings
        ]

    async def get_training(self, db_session: AsyncSession, training_id: UUID) -> Training:
        return await training_crud.training.get(db_session, training_id)

    async def list_active_trainings_for_room(self, db_session: AsyncSession, room_id: UUID) -> Sequence[Training]:
        return await training_crud.training.get_active_by_room(db_session, room_id)

    """Service for managing dweller training in training rooms."""

    def __init__(self):
        self.logger = logging.getLogger(__name__)

    @staticmethod
    def calculate_training_duration(
        current_stat: int, room_tier: int = 1, age_group: AgeGroupEnum | None = None
    ) -> int:
        """Calculate training duration in seconds.

        Base 7200s (2h) + 30min per current stat level; room tier scales it: T2 = 75%, T3 = 60%;
        elders take 1.5x the normal duration.
        """
        base_duration = game_config.training.base_duration_seconds
        per_level_increase = game_config.training.per_level_increase_seconds

        duration = base_duration + (current_stat * per_level_increase)

        tier_multiplier = game_config.training.get_tier_multiplier(room_tier)
        duration *= tier_multiplier

        if age_group is AgeGroupEnum.ELDER:
            duration *= game_config.training.elder_duration_multiplier

        return int(duration)

    async def can_start_training(
        self,
        db_session: AsyncSession,
        dweller: Dweller,
        room: Room,
    ) -> tuple[bool, str]:
        if room.category != RoomTypeEnum.TRAINING:
            return False, "Room is not a training room"

        # Youth focus play, not SPECIAL drills: training is maturity-gated like equipment; apprenticeship is the
        # separate youth learning path. Elders are mature adults.
        if purposeful_action_error(dweller, DwellerAction.TRAIN):
            if not dweller.is_mature:
                return (
                    False,
                    f"Only adult dwellers can train; {dweller.first_name} is still a {dweller.age_group.value}.",
                )
            return False, "This dweller's state prevents purposeful training."

        existing_training = await training_crud.training.get_active_by_dweller(db_session, dweller.id)
        if existing_training:
            return False, f"Dweller is already training {existing_training.stat_being_trained}"

        if dweller.status not in (DwellerStatusEnum.IDLE, DwellerStatusEnum.TRAINING):
            return False, f"Dweller is {dweller.status} and cannot train"

        reason = await self.room_refusal(db_session, dweller, room)
        return (False, reason) if reason else (True, "Can start training")

    async def room_refusal(self, db_session: AsyncSession, dweller: Dweller, room: Room) -> str | None:
        """Why this training room cannot take this adult, whatever they are doing now; None when it can."""
        if not room.ability:
            return "Training room has no assigned SPECIAL stat"

        stat_to_train = room.ability
        current_stat_value = SPECIALModel.get_stat(dweller, stat_to_train)

        if current_stat_value >= game_config.training.special_stat_max:
            return f"{stat_to_train.value} is already at maximum ({game_config.training.special_stat_max})"

        active_trainees = await training_crud.training.get_active_by_room(db_session, room.id)
        effective_capacity = room.capacity
        if effective_capacity is None and room.size is not None:
            # Calculate capacity based on room size: size/3*2 (minimum 1)
            effective_capacity = max(calculate_room_capacity(room.size), 1)
        if effective_capacity is not None and len(active_trainees) >= effective_capacity:
            return "Training room is at full capacity"
        return None

    async def resume_stranded(self, db_session: AsyncSession, vault_id: UUID) -> int:
        """Give each stranded adult trainee a session, or release them when the room cannot train them.

        Staged for the caller's commit. Heals postings made before every move into a training room started one.
        """
        from app.schemas.dweller import DwellerUpdate

        stranded = await training_crud.training.get_stranded_trainees(db_session, vault_id)
        for dweller in stranded:
            room = await room_crud.get_or_none(db_session, dweller.room_id) if dweller.room_id else None
            if room is not None and (await self.can_start_training(db_session, dweller, room))[0]:
                await self.start_training(db_session, dweller.id, room.id, commit=False)
            else:
                await dweller_crud.update(
                    db_session, dweller.id, DwellerUpdate(status=DwellerStatusEnum.IDLE, room_id=None), commit=False
                )
        return len(stranded)

    async def start_training(
        self,
        db_session: AsyncSession,
        dweller_id: UUID,
        room_id: UUID,
        *,
        commit: bool = True,
    ) -> Training:
        """Start training a dweller in a training room.

        With ``commit=False`` the training row and the dweller's assignment are staged for the
        caller's transaction instead of landing on their own boundary.
        """
        dweller = await dweller_crud.get(db_session, dweller_id)

        await db_session.refresh(dweller, with_for_update=True)
        # refresh() expires relationship attributes, dropping the eager-loaded pet; re-read so the training-speed
        # snapshot below sees it (B7).
        dweller = await dweller_crud.get(db_session, dweller_id)

        room = await room_crud.get(db_session, room_id)

        # Cross-vault assignment is a transfer, not training: reject it as move_to_room does, before capacity/stat
        # checks touch the foreign room and before the dweller's room_id is rewritten.
        if room.vault_id != dweller.vault_id:
            raise InvalidVaultTransferException(detail="A dweller can only train in a room within their own vault.")

        # A move into a training room already starts the session; a client that follows it with start is retrying, not
        # asking for a second round. Same room returns the live session; another room still needs the move path.
        active = await training_crud.training.get_active_by_dweller(db_session, dweller_id)
        if active is not None and active.room_id == room_id:
            return active

        can_train, reason = await self.can_start_training(db_session, dweller, room)
        if not can_train:
            if "already training" in reason.lower():
                raise ResourceConflictException(detail=reason)
            raise VaultOperationException(detail=reason)

        training = self._new_training(dweller, room)
        db_session.add(training)

        # One transaction for the whole transition: the training row and the dweller's assignment must land together
        # or not at all.
        from app.schemas.dweller import DwellerUpdate

        await dweller_crud.update(
            db_session,
            dweller.id,
            DwellerUpdate(status=DwellerStatusEnum.TRAINING, room_id=room.id),
            commit=False,
        )
        if commit:
            await db_session.commit()
            await db_session.refresh(training)
        else:
            await db_session.flush()

        self.logger.info("Started training %s for dweller %s", training.id, dweller.id)

        return training

    def _new_training(self, dweller: Dweller, room: Room, goal_stat_value: int = 10) -> Training:
        """Snapshot the stat, room tier and equipped pet for one round."""
        if room.ability is None or dweller.vault_id is None:
            raise VaultOperationException(detail="Training requires a room stat and a dweller in a vault")
        current_stat = SPECIALModel.get_stat(dweller, room.ability)
        speed_bonus = min(pet_modifiers_for(dweller).training_speed_pct, MAX_PCT_BONUS)
        duration = int(self.calculate_training_duration(current_stat, room.tier, dweller.age_group) * (1 - speed_bonus))
        now = utcnow()
        return Training(
            dweller_id=dweller.id,
            room_id=room.id,
            vault_id=dweller.vault_id,
            stat_being_trained=room.ability,
            current_stat_value=current_stat,
            target_stat_value=current_stat + 1,
            goal_stat_value=goal_stat_value,
            started_at=now,
            estimated_completion_at=now + timedelta(seconds=duration),
        )

    async def _lock_active_training(
        self, db_session: AsyncSession, training_id: UUID, operation: str, *, require_active: bool = True
    ) -> tuple[Training, Dweller]:
        """Lock the dweller before the session, matching assignment write order.

        With ``require_active=False`` a session that already finished is returned untouched rather than
        raising, so callers reconciling a snapshot of live sessions can skip it and keep going.
        """
        training = await training_crud.training.get(db_session, training_id)
        training = ensure_found(training, Training, identifier=training_id)
        dweller = await dweller_crud.get_for_update(db_session, training.dweller_id)
        dweller = ensure_found(dweller, Dweller, identifier=training.dweller_id)
        training = await training_crud.training.get_for_update(db_session, training_id)
        training = ensure_found(training, Training, identifier=training_id)
        if not training.is_active() and require_active:
            raise VaultOperationException(detail=f"Training is {training.status}, cannot {operation}")
        return training, dweller

    async def _repeat_training(self, db_session: AsyncSession, training: Training, dweller: Dweller) -> Training | None:
        vault = await vault_crud.get(db_session, training.vault_id)
        if not vault or not vault.continuous_training or training.room_id is None:
            return None
        if SPECIALModel.get_stat(dweller, training.stat_being_trained) >= training.goal_stat_value:
            return None
        room = await room_crud.get(db_session, training.room_id)
        # Legacy sessions may point at a foreign room: reject renewal, like start_training does.
        if not room or room.ability != training.stat_being_trained or room.vault_id != dweller.vault_id:
            return None
        can_train, _ = await self.can_start_training(db_session, dweller, room)
        if not can_train:
            return None
        # Refresh the equipped pet after locking; each round uses its current bonus.
        dweller = await dweller_crud.get(db_session, dweller.id)
        return self._new_training(dweller, room, training.goal_stat_value)

    async def set_training_goal(self, db_session: AsyncSession, training_id: UUID, goal: int) -> Training:
        """Serialize goal edits with completion so a successor inherits the saved goal."""
        training, _ = await self._lock_active_training(db_session, training_id, "change goal")
        if not training.target_stat_value <= goal <= game_config.training.special_stat_max:
            raise VaultOperationException(detail=f"Training goal must be between {training.target_stat_value} and 10")
        training.goal_stat_value = goal
        db_session.add(training)
        await db_session.commit()
        await db_session.refresh(training)
        return training

    async def update_training_progress(
        self,
        db_session: AsyncSession,
        training: Training,
        dweller: Dweller | None = None,
    ) -> Training:
        """Update training progress based on elapsed time.
        Auto-completes training if duration has elapsed.

        A paused vault freezes its clock, so the row is returned untouched: no completion, no progress
        write and no commit. The resume sweep shifts the deadlines of the rounds still active.
        """
        if not training.is_active():
            return training

        game_state = await game_state_crud.get_by_vault_id(db_session, training.vault_id)
        if game_state is not None and game_state.is_paused:
            return training

        now = utcnow()

        if now >= training.estimated_completion_at:
            return await self.complete_training(db_session, training.id, dweller=dweller)

        training.progress = self._elapsed_progress(training, now)
        db_session.add(training)
        await db_session.commit()
        await db_session.refresh(training)

        return training

    @staticmethod
    def _elapsed_progress(training: Training, now: datetime) -> float:
        total_duration = (training.estimated_completion_at - training.started_at).total_seconds()
        return max(0.0, min(1.0, (now - training.started_at).total_seconds() / total_duration))

    async def advance_progress(self, db_session: AsyncSession, trainings: Sequence[Training]) -> None:
        """Stage the elapsed progress of one vault's unfinished sessions as a single batched write.

        The pause state is read once for the batch; a paused vault leaves every row untouched.
        """
        game_state = await game_state_crud.get_by_vault_id(db_session, trainings[0].vault_id)
        if game_state is not None and game_state.is_paused:
            return
        now = utcnow()
        for training in trainings:
            training.progress = self._elapsed_progress(training, now)
        await db_session.flush()

    async def complete_training(
        self,
        db_session: AsyncSession,
        training_id: UUID,
        dweller: Dweller | None = None,
    ) -> Training:
        """Complete a training session and increase the dweller's SPECIAL stat."""
        training, dweller = await self._lock_active_training(db_session, training_id, "complete")
        if (
            training.room_id is None
            or dweller.room_id != training.room_id
            or dweller.status != DwellerStatusEnum.TRAINING
            or dweller.health <= 0
        ):
            return await self.cancel_training(db_session, training_id)

        stat_name = training.stat_being_trained.value.lower()
        current_value = SPECIALModel.get_stat(dweller, stat_name)
        new_value = min(current_value + 1, game_config.training.special_stat_max)

        SPECIALModel.set_stat(dweller, stat_name, new_value)
        db_session.add(dweller)

        training.status = TrainingStatus.COMPLETED
        training.completed_at = utcnow()
        training.progress = 1.0
        db_session.add(training)

        # The completed round, stat gain and optional successor share one commit.
        await db_session.flush()
        next_round = await self._repeat_training(db_session, training, dweller)
        if next_round is not None:
            db_session.add(next_round)

        from app.schemas.dweller import DwellerUpdate

        if next_round is None:
            await dweller_crud.update(
                db_session, dweller.id, DwellerUpdate(status=DwellerStatusEnum.IDLE, room_id=None), commit=False
            )

        # One transaction: the stat, the session status, and the dweller's release must land together or not at all.
        await db_session.commit()
        await db_session.refresh(training)
        await db_session.refresh(dweller)

        # Emit DWELLER_TRAINED event for objective tracking (after commit)
        await event_bus.emit(
            GameEvent.DWELLER_TRAINED,
            training.vault_id,
            {
                "dweller_id": str(dweller.id),
                "stat_trained": training.stat_being_trained.value,
                "new_value": new_value,
            },
        )

        # Send notification (non-critical, don't break completion on failure)
        await notification_service.notify_owner(
            db_session,
            training.vault_id,
            context=f"training_complete vault={training.vault_id} dweller={dweller.id}",
            sender=lambda user_id: notification_service.notify_training_complete(
                db_session,
                user_id=user_id,
                vault_id=training.vault_id,
                dweller_id=dweller.id,
                dweller_name=f"{dweller.first_name} {dweller.last_name or ''}".strip(),
                stat_name=training.stat_being_trained.value,
                meta_data={
                    "dweller_id": str(dweller.id),
                    "stat_name": training.stat_being_trained.value,
                    "old_value": current_value,
                    "new_value": new_value,
                    "training_continues": next_round is not None,
                    "goal_reached": new_value >= training.goal_stat_value,
                },
            ),
        )

        self.logger.info(
            f"Completed training: Dweller {dweller.first_name} increased "
            f"{training.stat_being_trained.value} from {current_value} to {new_value}"
        )

        return training

    async def cancel_training(
        self,
        db_session: AsyncSession,
        training_id: UUID,
        dweller: Dweller | None = None,
        *,
        commit: bool = True,
        require_active: bool = True,
    ) -> Training:
        """Cancel an active training session.
        Dweller does not gain the stat increase.

        ``require_active=False`` makes cancellation idempotent for reconciliation: a session that
        already ended is returned as-is instead of raising.
        """
        training, dweller = await self._lock_active_training(
            db_session, training_id, "cancel", require_active=require_active
        )
        if not training.is_active():
            return training

        training.status = TrainingStatus.CANCELLED
        training.completed_at = utcnow()
        db_session.add(training)

        from app.schemas.dweller import DwellerUpdate

        if dweller.room_id == training.room_id and dweller.status == DwellerStatusEnum.TRAINING:
            await dweller_crud.update(
                db_session, dweller.id, DwellerUpdate(status=DwellerStatusEnum.IDLE, room_id=None), commit=False
            )

        # One transaction: the cancelled session and the dweller's release must land together or not at all.
        if commit:
            await db_session.commit()
        else:
            await db_session.flush()
        await db_session.refresh(training)

        self.logger.info(
            f"Cancelled training: Dweller {dweller.first_name} stopped training {training.stat_being_trained.value}"
        )

        return training


training_service = TrainingService()
