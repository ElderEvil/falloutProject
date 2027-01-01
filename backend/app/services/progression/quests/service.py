import logging
import random
from collections.abc import Callable, Sequence
from contextlib import suppress
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import func, inspect
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import (
    DwellerStatusEnum,
    EncounterBand,
    NotificationPriority,
    NotificationType,
    QuestDungeonStatus,
    QuestType,
)
from app.core.event_bus import GameEvent, event_bus
from app.core.game_config import game_config
from app.crud.game_state import game_state_crud
from app.crud.quest import SCHEDULED_QUEST_TYPES
from app.crud.storage import storage as storage_crud
from app.models.item import Item
from app.models.quest import Quest
from app.models.storage import Storage
from app.models.team import TeamMember
from app.models.vault_quest import VaultQuestCompletionLink
from app.schemas.quest import EligibleDwellerRead, QuestCreate, QuestRead, QuestSupplies, QuestUpdate
from app.schemas.rewards import format_reward_summary, granted_reward_adapter
from app.services.notification_service import notification_service
from app.services.progression.objectives.refresh_service import objective_periods
from app.services.progression.quests import availability, dungeon
from app.services.progression.quests.availability import QuestAvailability
from app.services.progression.quests.requirements import (
    individual_meets_requirement,
    party_missing_requirements,
    vault_missing_item_requirements,
)
from app.services.rewards import resources, settlement
from app.services.team_service import team_service
from app.utils.combat import total_combat_power
from app.utils.dweller_availability import DwellerAction, availability_error
from app.utils.encounter import band_damage, quest_encounter_profile
from app.utils.exceptions import (
    AccessDeniedException,
    FeatureDisabledException,
    InsufficientResourcesException,
    QuestRushPriceChangedException,
    ResourceConflictException,
    ValidationException,
    ensure_found,
)
from app.utils.quest_duration import (
    STATE_QUEST_CATEGORIES,
    effective_quest_duration_minutes,
    quest_duration_range,
    quest_return_leg_minutes,
    resolve_quest_duration_minutes,
)
from app.utils.quest_rush import remaining_rush_minutes, rush_price_bottles
from app.utils.quest_scene import quest_scene
from app.utils.reward_delivery import defer_reward_delivery
from app.utils.time import utcnow

logger = logging.getLogger(__name__)


class QuestService:
    @staticmethod
    def _roll_mishap(quest: Quest, snapshot: dict | None) -> dict | None:
        """Baseline setback: even a strong party fails ``quest_mishap_chance`` of the time.

        Rolled once at start and stored with the band, so a rush, reload or retried arrival cannot re-roll it.
        The training chain is exempt.
        """
        if quest.chain_id == "vault_tec_training":
            return snapshot
        if random.random() >= game_config.exploration.dispatch.quest_mishap_chance:
            return snapshot
        return (snapshot or {"rules_version": 1, "band": EncounterBand.CLEAN.value, "damage": {}}) | {"mishap": True}

    @staticmethod
    def _quest_profile(quest: Quest):
        """The combat profile a quest resolves against, or None when strength does not gate it."""
        return quest_encounter_profile(
            quest.quest_category, quest.chain_id, quest.chain_order, quest.quest_requirements, quest.danger
        )

    def _danger_snapshot(self, quest: Quest, party: list) -> dict | None:
        """Start-time band for a combat quest; None keeps legacy quests resolution-free."""
        profile = self._quest_profile(quest)
        if profile is None:
            return None
        party_power = total_combat_power(party)
        band = profile.band(party_power)
        return {
            "rules_version": 1,
            "ref_level": profile.ref_level,
            "min_party": profile.min_party,
            "required_power": profile.required_power,
            "complete_power": profile.complete_power,
            "party_power": party_power,
            "band": band.value,
            "lethal": False,
            "damage": {str(dweller.id): band_damage(dweller.max_health, band) for dweller in party},
        }

    def _start_duration_minutes(self, quest: Quest, party: list, office_tier: int | None) -> int:
        """Resolve the catalog range for this party (flag-gated), then apply multiplier and tier."""
        by_party = game_config.features.quest_duration_by_party
        profile = self._quest_profile(quest) if by_party else None
        party_power = total_combat_power(party) if profile is not None and party else None
        selected = resolve_quest_duration_minutes(
            quest_duration_range(quest), party_power=party_power, profile=profile, by_party=by_party
        )
        return effective_quest_duration_minutes(selected, office_tier=office_tier, quest_type=quest.quest_type)

    @staticmethod
    def _release_dwellers(dwellers: list) -> None:
        for dweller in dwellers:
            dweller.status = DwellerStatusEnum.IDLE
            dweller.room_id = None

    async def check_and_complete_quests(self, db_session: AsyncSession, vault_id: UUID | None = None) -> int:
        """Start return legs for elapsed quests and finalize parties that arrived home.

        Returns the number of quests finalized (made ready to claim) this run.
        """
        now = utcnow()
        duration_minutes = func.coalesce(VaultQuestCompletionLink.duration_minutes, Quest.duration_minutes)
        if db_session.bind and db_session.bind.dialect.name == "sqlite":
            expires_at = func.datetime(
                VaultQuestCompletionLink.started_at,
                func.printf("+%s minutes", duration_minutes),
            )
        else:
            expires_at = VaultQuestCompletionLink.started_at + func.make_interval(0, 0, 0, 0, 0, duration_minutes)

        expired_candidates = [
            (link.quest_id, link.vault_id)
            for link in await crud.quest_crud.get_expired_party_links(
                db_session, now=now, expires_at=expires_at, vault_id=vault_id
            )
        ]
        for quest_id, candidate_vault_id in expired_candidates:
            try:
                await self.start_quest_return(db_session, quest_id, candidate_vault_id)
            except Exception:
                # Keep one quest failure isolated; the raw-session completion path is tested end to end.
                # The rollback releases any row locks the failed attempt held.
                await db_session.rollback()
                logger.exception(f"Failed to start return for quest {quest_id} for vault {candidate_vault_id}")
            else:
                logger.info(f"Quest {quest_id} travel phase finished for vault {candidate_vault_id}")

        arrived_candidates = [
            (link.quest_id, link.vault_id)
            for link in await crud.quest_crud.get_arrived_party_links(db_session, now=now, vault_id=vault_id)
        ]
        completed_count = 0
        for quest_id, candidate_vault_id in arrived_candidates:
            try:
                await self.mark_quest_ready_to_claim(db_session, quest_id, candidate_vault_id)
                link = await crud.quest_crud.get_link(db_session, quest_id=quest_id, vault_id=candidate_vault_id)
                if link is not None and link.is_reward_ready:
                    completed_count += 1
                    logger.info(f"Quest {quest_id} is ready to claim for vault {candidate_vault_id}")
            except Exception:
                # Keep one quest failure isolated; the raw-session completion path is tested end to end.
                # The rollback releases any row locks the failed attempt held.
                await db_session.rollback()
                logger.exception(f"Failed to auto-complete quest {quest_id} for vault {candidate_vault_id}")

        return completed_count

    async def start_quest_return(
        self,
        db_session: AsyncSession,
        quest_id: UUID,
        vault_id: UUID,
        *,
        commit: bool = True,
        allow_early: bool = False,
        now: datetime | None = None,
    ) -> VaultQuestCompletionLink:
        """Send a finished quest party home; rewards wait until they arrive.

        ``commit=False`` stages the leg for a caller that owns the transaction (a rush);
        ``allow_early`` skips the elapsed-time guard for that same caller.
        """
        from app.utils.exceptions import ValidationException, ensure_found

        await crud.vault.lock_for_update(db_session, vault_id)
        await crud.vault.lock_for_update(db_session, vault_id)
        link = await crud.quest_crud.get_link_for_update(db_session, quest_id=quest_id, vault_id=vault_id)
        link = ensure_found(link, VaultQuestCompletionLink, identifier=f"quest {quest_id} for vault {vault_id}")
        if link.started_at is None:
            raise ValidationException("Quest must be started before it can be completed")
        if link.is_completed or link.is_reward_ready:
            raise ValidationException("Quest party is already home")
        if link.return_completes_at is not None:
            raise ValidationException("Party is already travelling home")

        quest = await crud.quest_crud.get_or_none(db_session, quest_id)
        quest = ensure_found(quest, Quest, identifier=quest_id)
        duration = link.duration_minutes if link.duration_minutes is not None else quest.duration_minutes
        if not allow_early and (now or utcnow()) < link.started_at + timedelta(minutes=duration):
            raise ValidationException("Quest is still in progress")

        run = await crud.quest_crud.get_dungeon_run(db_session, link)
        if run is not None:
            await dungeon.wait_at_destination(db_session, run, quest)
            if commit:
                await notification_service.commit_and_deliver_transaction(db_session)
            else:
                await db_session.flush()
            return link
        link.start_return(quest_return_leg_minutes(duration))
        if commit:
            await db_session.commit()
            await db_session.refresh(link)
        else:
            await db_session.flush()

        logger.info(f"Quest {quest_id} party started travelling home for vault {vault_id}")
        return link

    async def start_quest(
        self,
        db_session: AsyncSession,
        quest_id: UUID,
        vault_id: UUID,
        *,
        dweller_ids: list[UUID] | None = None,
        supplies: QuestSupplies | None = None,
    ) -> VaultQuestCompletionLink:
        """Start a quest or ready a state objective."""
        from app.utils.exceptions import (
            AccessDeniedException,
            ValidationException,
            ensure_found,
        )

        # Serialize capacity checks and starts, including attempts on different quests.
        await crud.vault.lock_for_update(db_session, vault_id)
        link = await crud.quest_crud.get_link(db_session, quest_id=quest_id, vault_id=vault_id)

        link = ensure_found(link, VaultQuestCompletionLink, identifier=f"quest {quest_id} for vault {vault_id}")

        await db_session.refresh(link)
        if not link.is_visible:
            raise AccessDeniedException("Quest is not currently offered")

        quest = await crud.quest_crud.get_or_none(db_session, quest_id)
        quest = ensure_found(quest, Quest, identifier=quest_id)
        if quest.quest_type in (QuestType.DAILY, QuestType.REPEATABLE):
            # The offer was revealed by the rotation of its period; under this same vault
            # lock a stale stamp means the visible set is expired and dispatching it
            # would hand out yesterday's draw. The client's next read rotates and retries.
            state = await game_state_crud.get_or_create(db_session, vault_id, commit=False)
            daily, weekly = objective_periods(utcnow())
            stamped = state.daily_quests_period if quest.quest_type == QuestType.DAILY else state.weekly_quests_period
            current = daily if quest.quest_type == QuestType.DAILY else weekly
            if stamped is None or stamped < current:
                raise ResourceConflictException("Quest offer has expired; refresh the quest list and retry")
        if link.is_completed:
            raise AccessDeniedException("Quest already completed")
        if link.started_at is not None:
            raise ResourceConflictException("Quest is already in progress")

        packed = await dungeon.pack(db_session, vault_id, quest, supplies)
        if quest.quest_category in STATE_QUEST_CATEGORIES:
            if dweller_ids is not None:
                raise ValidationException("State objectives cannot take a quest party")
            link.is_reward_ready = True
            await db_session.commit()
            await db_session.refresh(link)
            return link
        if quest.duration_minutes is None or quest.duration_minutes <= 0:
            raise ValidationException("Quest duration must be a positive value")

        office_tier = await crud.room.get_room_tier_by_name(db_session, vault_id, availability.OFFICE_ROOM_TYPE)
        slot_limit = office_tier or 0
        if slot_limit == 0:
            raise ResourceConflictException("No quest slots available. Build the Overseer's Office.")
        if await crud.quest_crud.count_active_timed_quests(db_session, vault_id) >= slot_limit:
            raise ResourceConflictException(f"All {slot_limit} quest slots are in use")

        if dweller_ids is not None:
            await team_service.assign_quest_team(db_session, quest_id, vault_id, dweller_ids)
        members = await crud.team_crud.get_quest_team(db_session, quest_id, vault_id)
        if not members:
            raise ValidationException("Assign at least one dweller before starting this quest")

        state = inspect(quest)
        if state is not None and "quest_requirements" in state.unloaded:
            await db_session.refresh(quest, ["quest_requirements"])
        locked_party = await crud.dweller.get_many_for_update(db_session, [member.dweller_id for member in members])
        if len(locked_party) != len(members):
            raise ValidationException("A selected dweller is no longer available")
        for dweller in locked_party:
            error = availability_error(dweller, action=DwellerAction.EXPLORE, require_healthy=False)
            if error is not None:
                raise ValidationException(f"Dweller {dweller.id} {error}")
        party_dwellers = locked_party
        # ITEM is vault-scoped, so it is gated here. ROOM/DWELLER_COUNT/QUEST_COMPLETED live in
        # vault_missing_requirements and are enforced by start_quest_for_vault via quest_availability, which every
        # production caller runs before this method.
        missing = await vault_missing_item_requirements(db_session, vault_id, quest)
        missing += party_missing_requirements(party_dwellers, quest)
        if missing:
            raise ValidationException("; ".join(missing))

        for dweller in party_dwellers:
            dweller.status = DwellerStatusEnum.QUESTING
            dweller.room_id = None

        interactive = dungeon.dispatch(
            db_session,
            quest,
            vault_id,
            [m.dweller_id for m in members],
            packed,
            level=availability.highest_mandatory_level_requirement(quest),
        )
        link.encounter_snapshot = (
            None if interactive else self._roll_mishap(quest, self._danger_snapshot(quest, party_dwellers))
        )
        link.started_at = utcnow()
        link.is_reward_ready = False
        link.duration_minutes = self._start_duration_minutes(quest, party_dwellers, office_tier)

        await db_session.commit()
        await db_session.refresh(link)

        logger.info(f"Started quest {quest_id} for vault {vault_id} with duration {link.duration_minutes} minutes")
        return link

    async def start_quest_for_vault(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        quest_id: UUID,
        *,
        dweller_ids: list[UUID] | None = None,
        supplies: QuestSupplies | None = None,
    ) -> QuestRead:
        """Start a quest for a vault, checking availability first.

        The whole start workflow lives here so the router only authorizes and
        delegates.
        """
        quest = await crud.quest_crud.get_or_none(db_session, quest_id)
        quest = ensure_found(quest, Quest, identifier=quest_id)

        # Precedence: no link (404), then hidden (403), then requirements (400).
        link = await crud.quest_crud.get_link(db_session, quest_id=quest_id, vault_id=vault_id)
        link = ensure_found(link, VaultQuestCompletionLink, identifier=f"quest {quest_id} for vault {vault_id}")
        if not link.is_visible:
            raise AccessDeniedException("Quest is not currently offered")

        await db_session.refresh(quest, ["quest_requirements"])

        availability = await self.get_quest_availability(db_session, vault_id, quest)
        if not availability.available:
            detail = (
                f"Missing requirements: {', '.join(availability.missing)}"
                if availability.missing
                else (availability.lock_reason or "Quest is not available")
            )
            raise ValidationException(detail=detail)

        await self.start_quest(db_session, quest_id, vault_id, dweller_ids=dweller_ids, supplies=supplies)
        return await self.get_vault_quest(db_session, vault_id, quest_id)

    async def assign_quest_to_vault(
        self, db_session: AsyncSession, quest_id: UUID, vault_id: UUID, *, is_visible: bool = True
    ) -> VaultQuestCompletionLink:
        """Assign a quest to a vault; daily, weekly and event visibility stays scheduler-owned."""
        quest = await crud.quest_crud.get(db_session, quest_id)
        quest = ensure_found(quest, Quest, identifier=quest_id)
        if quest.quest_type in SCHEDULED_QUEST_TYPES:
            raise ValidationException("Daily, weekly and event quest visibility is managed by the scheduler")
        link = await crud.quest_crud.assign_to_vault(
            db_session=db_session, quest_id=quest_id, vault_id=vault_id, is_visible=is_visible, commit=False
        )
        await db_session.commit()
        await db_session.refresh(link)
        return link

    async def get_quest_availability(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        quest: Quest,
        *,
        has_office: bool | None = None,
        completed_quest_ids: set[UUID] | None = None,
        resolve_quest: Callable[[UUID], Quest | None] | None = None,
    ) -> QuestAvailability:
        """Whether a vault can start a quest; delegates to the availability policy."""
        return await availability.quest_availability(
            db_session,
            vault_id,
            quest,
            has_office=has_office,
            completed_quest_ids=completed_quest_ids,
            resolve_quest=resolve_quest,
        )

    async def get_quests_for_vault(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        skip: int = 0,
        limit: int = 100,
        available_only: bool = False,
    ) -> Sequence[QuestRead]:
        """Vault quest read; delegates to the availability policy."""
        reads = await availability.get_quests_for_vault(db_session, vault_id, skip, limit, available_only)
        await dungeon.annotate_board(db_session, vault_id, reads)
        return reads

    async def list_quest_templates(
        self, db_session: AsyncSession, *, skip: int = 0, limit: int = 100
    ) -> Sequence[QuestRead]:
        """List global quest templates (not vault-scoped)."""
        return await crud.quest_crud.get_multi(db_session, skip=skip, limit=limit)

    async def create_quest_template(self, db_session: AsyncSession, quest_data: QuestCreate) -> QuestRead:
        """Create a global quest template; the service owns the commit."""
        quest = await crud.quest_crud.create(db_session, quest_data, commit=False)
        result = await crud.quest_crud.build_read(db_session, quest)
        await db_session.commit()
        return result

    async def get_vault_quest(self, db_session: AsyncSession, vault_id: UUID, quest_id: UUID) -> QuestRead:
        """Load a quest only when it is assigned to the vault."""
        office_tier = await crud.room.get_room_tier_by_name(db_session, vault_id, availability.OFFICE_ROOM_TYPE)
        read = await crud.quest_crud.get_read_for_vault(
            db_session, quest_id=quest_id, vault_id=vault_id, office_tier=office_tier
        )
        quest = ensure_found(read, Quest, identifier=quest_id)
        await dungeon.annotate_board(db_session, vault_id, [quest])
        return quest

    async def update_quest_template(
        self, db_session: AsyncSession, quest_id: UUID, quest_data: QuestUpdate
    ) -> QuestRead:
        """Update a global quest template; the service owns the commit."""
        quest = await crud.quest_crud.update(db_session, quest_id, quest_data, commit=False)
        result = await crud.quest_crud.build_read(db_session, quest)
        await db_session.commit()
        return result

    async def delete_quest_template(self, db_session: AsyncSession, quest_id: UUID) -> None:
        """Delete a global quest template; the service owns the commit."""
        await crud.quest_crud.delete(db_session, quest_id, commit=False)
        await db_session.commit()

    async def get_party_members(self, db_session: AsyncSession, quest_id: UUID, vault_id: UUID) -> Sequence[TeamMember]:
        """Party members assigned to a quest for a vault."""
        return await crud.team_crud.get_quest_team(db_session, quest_id, vault_id)

    async def mark_quest_ready_to_claim(
        self,
        db_session: AsyncSession,
        quest_id: UUID,
        vault_id: UUID,
        *,
        commit: bool = True,
        allow_early: bool = False,
        now: datetime | None = None,
    ) -> Quest:
        """Return a finished party and make its rewards available to claim.

        This is the only path that resolves the encounter snapshot, applies its damage
        and releases the party. ``commit=False`` stages all of that for the caller
        (a rush) and leaves the arrival notification to it; ``allow_early`` skips the
        arrival wait.
        """
        from app.utils.exceptions import ValidationException, ensure_found

        await crud.vault.lock_for_update(db_session, vault_id)
        link = await crud.quest_crud.get_link_for_update(db_session, quest_id=quest_id, vault_id=vault_id)
        link = ensure_found(link, VaultQuestCompletionLink, identifier=f"quest {quest_id} for vault {vault_id}")
        if link.started_at is None:
            raise ValidationException("Quest must be started before it can be completed")

        quest = await crud.quest_crud.get_or_none(db_session, quest_id)
        quest = ensure_found(quest, Quest, identifier=quest_id)
        if link.is_reward_ready:
            # Another worker already made it claimable; end the transaction so the
            # link lock cannot deadlock a vault-first writer in the same request.
            if commit:
                await db_session.commit()
            return quest
        if link.return_completes_at is None:
            raise ValidationException("Party has not been sent home")
        if not allow_early and (now or utcnow()) < link.return_completes_at:
            raise ValidationException("Party is still travelling home")

        run = await crud.quest_crud.get_dungeon_run(db_session, link)
        if run and run.status not in {
            QuestDungeonStatus.CLEARED,
            QuestDungeonStatus.RETREATED,
            QuestDungeonStatus.DEFEATED,
        }:
            raise ValidationException("Finish the quest rooms before returning")
        if run and run.supplies:
            await dungeon.unpack(db_session, run)
        members = await crud.team_crud.get_quest_team(db_session, quest_id, vault_id)
        member_ids = [member.dweller_id for member in members]
        dwellers = await crud.dweller.get_many_for_update(db_session, member_ids) if member_ids else []
        snapshot = link.encounter_snapshot
        if snapshot is not None:
            for dweller in dwellers:
                damage = int(snapshot["damage"].get(str(dweller.id), 0))
                if damage:
                    dweller.health = max(1, dweller.health - damage)
        if (run and run.status != QuestDungeonStatus.CLEARED) or (
            snapshot is not None
            and (snapshot.get("mishap") or EncounterBand(snapshot["band"]) is not EncounterBand.CLEAN)
        ):
            self._release_dwellers(dwellers)
            link.started_at = None
            link.duration_minutes = None
            link.return_started_at = None
            link.return_completes_at = None
            link.encounter_snapshot = None
            link.is_reward_ready = False
            if commit:
                await db_session.commit()
                await self._announce_arrival_outcome(db_session, quest, vault_id, claimable=False)
            else:
                await db_session.flush()
            return quest
        self._release_dwellers(dwellers)
        link.is_reward_ready = True
        if commit:
            await db_session.commit()
            await self._announce_arrival_outcome(db_session, quest, vault_id, claimable=True)
        else:
            await db_session.flush()

        return quest

    @staticmethod
    def _reject_unrushable(link: VaultQuestCompletionLink, quest: Quest, *, max_duration_minutes: int) -> None:
        """Every refusal is specific and none of them may consume a bottle."""
        if link.is_completed:
            raise ResourceConflictException("Quest is already completed")
        if link.is_reward_ready:
            raise ResourceConflictException("Quest party is already home; claim the rewards instead")
        if link.started_at is None:
            raise ValidationException("Quest is not in progress")
        duration = link.duration_minutes if link.duration_minutes is not None else quest.duration_minutes
        if duration is None or duration <= 0:
            raise ValidationException("Quest has no timed window to rush")
        if duration > max_duration_minutes:
            raise ValidationException(f"Quests longer than {max_duration_minutes} minutes must run their course")

    @staticmethod
    def _ensure_quoted_price(expected_price: int | None, price: int) -> None:
        """Refuse a stale quote before any bottle is taken; the quote is a guard, never a charge."""
        if expected_price is not None and expected_price != price:
            raise QuestRushPriceChangedException(expected=expected_price, actual=price)

    @staticmethod
    async def _consume_rush_bottles(db_session: AsyncSession, vault_id: UUID, price: int) -> list[Item]:
        """Take exactly ``price`` stored bottles; a short inventory deletes nothing."""
        bottles = await storage_crud.get_nuka_cola_for_update(db_session, vault_id)
        if len(bottles) < price:
            raise InsufficientResourcesException(resource_name="Nuka-Cola", resource_amount=price - len(bottles))
        await storage_crud.delete_items(db_session, bottles[:price])
        return bottles

    async def rush_quest(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        quest_id: UUID,
        *,
        expected_price: int | None = None,
    ) -> tuple[QuestRead, int, int]:
        """Spend stored Nuka-Cola to bring a quest party home now.

        Locks storage before the quest link (the tick's vault-first order), prices the
        live leg once, then consumes the priced bottles and runs the real transitions —
        start the return leg and arrive — before one commit. A failure anywhere charges
        nothing; a second call sees the reward-ready link and conflicts before touching
        the inventory. A repelled band still costs the bottles — the rush bought the
        encounter's resolution, not a win.

        ``expected_price`` is the quote the player confirmed, never a charge: the price
        is always computed here, and a stale quote refuses before any bottle is taken
        (the party can flip from the expedition to the pricier trip home between the
        read and this call).
        """
        config = game_config.nuka_rush
        if not config.enabled:
            raise FeatureDisabledException("Nuka-Cola rushes are disabled.")

        price = 0
        bottles: list[Item] = []
        try:
            await crud.vault.lock_for_update(db_session, vault_id)
            storage_obj = await storage_crud.get_by_vault_for_update(db_session, vault_id)
            ensure_found(storage_obj, Storage, vault_id, identifier_type="vault_id")
            link = await crud.quest_crud.get_link_for_update(db_session, quest_id=quest_id, vault_id=vault_id)
            link = ensure_found(link, VaultQuestCompletionLink, identifier=f"quest {quest_id} for vault {vault_id}")
            quest = await crud.quest_crud.get_or_none(db_session, quest_id)
            quest = ensure_found(quest, Quest, identifier=quest_id)

            self._reject_unrushable(link, quest, max_duration_minutes=config.max_duration_minutes)

            now = utcnow()
            duration = link.duration_minutes if link.duration_minutes is not None else quest.duration_minutes
            attempt = await crud.quest_crud.get_dungeon_run(db_session, link)
            dungeon.require_travelling(attempt)
            remaining = remaining_rush_minutes(
                now=now,
                started_at=link.started_at,
                duration_minutes=duration,
                return_completes_at=link.return_completes_at,
            )
            price = rush_price_bottles(remaining, config)
            # The one priced moment: refuse a stale quote before the only storage write.
            self._ensure_quoted_price(expected_price, price)
            bottles = await self._consume_rush_bottles(db_session, vault_id, price)
            if link.return_completes_at is None:
                await self.start_quest_return(db_session, quest_id, vault_id, commit=False, allow_early=True, now=now)
            if link.return_completes_at is not None:
                await self.mark_quest_ready_to_claim(
                    db_session, quest_id, vault_id, commit=False, allow_early=True, now=now
                )
            await db_session.commit()
        except Exception:
            notification_service.discard_deferred_notifications(db_session)
            await db_session.rollback()
            raise

        logger.info(f"Rushed quest {quest_id} for vault {vault_id} with {price} Nuka-Cola")
        if attempt and attempt.status == QuestDungeonStatus.WAITING:
            await notification_service.deliver_deferred_notifications(db_session)
        else:
            await self._announce_arrival_outcome(db_session, quest, vault_id, claimable=link.is_reward_ready)
        read = await crud.quest_crud.get_read_for_vault(db_session, quest_id=quest_id, vault_id=vault_id)
        read = ensure_found(read, QuestRead, identifier=f"quest {quest_id} for vault {vault_id}")
        await dungeon.annotate_board(db_session, vault_id, [read])
        return read, price, len(bottles) - price

    async def _announce_quest_arrival(self, db_session: AsyncSession, quest: Quest, vault_id: UUID) -> None:
        """Best-effort arrival notification when a quest party returns home."""
        try:
            vault = await crud.vault.get_or_none(db_session, vault_id, include_deleted=True)
            if vault and vault.user_id:
                await notification_service.notify_quest_party_returned(
                    db_session,
                    user_id=vault.user_id,
                    vault_id=vault_id,
                    quest_id=quest.id,
                    quest_title=quest.title,
                    scene=quest_scene(quest.id, quest.quest_category, success=True),
                )
        except Exception:
            logger.exception(f"Failed to send quest arrival notification for '{quest.title}'")

    async def _announce_quest_failure(self, db_session: AsyncSession, quest: Quest, vault_id: UUID) -> None:
        try:
            vault = await crud.vault.get_or_none(db_session, vault_id, include_deleted=True)
            if vault and vault.user_id:
                await notification_service.create_and_send(
                    db_session,
                    user_id=vault.user_id,
                    vault_id=vault_id,
                    notification_type=NotificationType.QUEST_COMPLETE,
                    priority=NotificationPriority.HIGH,
                    title="Quest Failed",
                    message=(
                        f"'{quest.title}': {quest_scene(quest.id, quest.quest_category, success=False)} "
                        "The party is home and the quest can be retried."
                    ),
                    meta_data={
                        "quest_id": str(quest.id),
                        "vault_id": str(vault_id),
                        "quest_title": quest.title,
                        "phase": "failed",
                        "ready_to_claim": False,
                    },
                )
        except Exception:
            logger.exception("Failed to announce quest failure")

    async def _announce_arrival_outcome(
        self, db_session: AsyncSession, quest: Quest, vault_id: UUID, *, claimable: bool
    ) -> None:
        """Arrival feedback after the transaction closed: claimable, or failed and retryable."""
        if claimable:
            await self._announce_quest_arrival(db_session, quest, vault_id)
        else:
            await self._announce_quest_failure(db_session, quest, vault_id)

    async def claim_quest_rewards(
        self, db_session: AsyncSession, quest_id: UUID, vault_id: UUID
    ) -> tuple[Quest, list[Any]]:
        """Atomically deliver rewards that a returning party has made claimable."""
        from app.utils.exceptions import ValidationException, ensure_found

        # Same lock order as assignment (vault row before the quest-link row):
        # assignment locks vault -> link, a claim locks link -> vault caps, so
        # without this shared prefix the two can deadlock.
        await crud.vault.lock_for_update(db_session, vault_id)
        link = await crud.quest_crud.get_link(db_session, quest_id=quest_id, vault_id=vault_id)
        link = ensure_found(link, VaultQuestCompletionLink, identifier=f"quest {quest_id} for vault {vault_id}")
        if not link.is_reward_ready:
            raise ValidationException("Quest rewards are not ready to claim")

        run = await crud.quest_crud.get_dungeon_run(db_session, link)
        if run and run.status != QuestDungeonStatus.CLEARED:
            raise ValidationException("Clear the quest before claiming rewards")
        quest = None
        try:
            quest = await crud.quest_crud.get(db_session, quest_id)
            completed_link = await crud.quest_crud.mark_completed(db_session, quest_id=quest_id, vault_id=vault_id)
            granted_rewards = await self._settle_quest_rewards(
                db_session, quest, vault_id, run.pending_loot if run else None
            )
            if run:
                run.pending_loot = []
            completed_link.granted_rewards = [
                granted_reward_adapter.validate_python(reward).model_dump(mode="json") for reward in granted_rewards
            ]
            await db_session.commit()
        except Exception:
            await db_session.rollback()
            if quest is not None:
                with suppress(Exception):
                    await db_session.refresh(quest)
            raise

        await self._announce_quest_completion(db_session, quest, vault_id, granted_rewards)
        return quest, granted_rewards

    async def _settle_quest_rewards(
        self, db_session: AsyncSession, quest: Quest, vault_id: UUID, pending_loot: list[dict[str, Any]] | None = None
    ) -> list[dict[str, Any]]:
        """Grant every quest reward within the completion transaction."""
        async with defer_reward_delivery(db_session):
            if pending_loot is None:
                await db_session.refresh(quest, ["quest_rewards"])
                granted_rewards = await settlement.process_quest_rewards(db_session, vault_id, quest)
            else:
                granted_rewards = await settlement.process_quest_rewards(
                    db_session, vault_id, quest, pending_loot=pending_loot
                )
            members = await crud.team_crud.get_quest_team(db_session, quest.id, vault_id)
            if members:
                experience_reward = await resources.grant_experience(
                    db_session, [member.dweller_id for member in members], quest.duration_minutes * 10
                )
                experience_reward["name"] = "Quest experience"
                granted_rewards.append(experience_reward)

        if granted_rewards:
            granted_models = [granted_reward_adapter.validate_python(reward) for reward in granted_rewards]
            logger.info(f"Granted rewards for quest '{quest.title}': {format_reward_summary(granted_models)}")

        return granted_rewards

    async def _announce_quest_completion(
        self, db_session: AsyncSession, quest: Quest, vault_id: UUID, granted_rewards: list[dict[str, Any]]
    ) -> None:
        """Publish reward and completion feedback after successful settlement."""

        async def emit(event: GameEvent, payload: dict[str, Any]) -> None:
            await event_bus.emit(event, vault_id, payload)

        leveled_up_dwellers = []
        for reward in granted_rewards:
            kind = reward["reward_type"]
            if kind == "caps":
                await emit(GameEvent.RESOURCE_COLLECTED, {"resource_type": "caps", "amount": reward["amount"]})
            elif kind in ("item", "stimpak"):
                item_type = "stimpak" if kind == "stimpak" else reward.get("item_type", "item")
                await emit(GameEvent.ITEM_COLLECTED, {"item_type": item_type, "amount": reward.get("amount", 1)})
            elif kind == "experience":
                for raw_dweller_id in reward["leveled_up"]:
                    dweller = await crud.dweller.get_or_none(
                        db_session, UUID(str(raw_dweller_id)), include_deleted=True
                    )
                    if dweller:
                        leveled_up_dwellers.append(dweller)
                        await emit(
                            GameEvent.DWELLER_LEVEL_UP,
                            {
                                "dweller_id": str(dweller.id),
                                "level": dweller.level,
                                "old_level": dweller.level - 1,
                                "amount": 1,
                            },
                        )

        await emit(
            GameEvent.QUEST_COMPLETED,
            {"quest_id": str(quest.id), "quest_title": quest.title, "quest_type": quest.quest_type.value},
        )

        try:
            vault = await crud.vault.get_or_none(db_session, vault_id, include_deleted=True)
            if vault and vault.user_id:
                for dweller in leveled_up_dwellers:
                    await notification_service.notify_level_up(
                        db_session,
                        user_id=vault.user_id,
                        vault_id=vault_id,
                        dweller_id=dweller.id,
                        dweller_name=f"{dweller.first_name} {dweller.last_name or ''}".strip(),
                        new_level=dweller.level,
                        meta_data={"old_level": dweller.level - 1, "new_level": dweller.level},
                    )
        except Exception:
            logger.exception(f"Failed to send quest completion notification for '{quest.title}'")

    async def get_eligible_dwellers(
        self, db_session: AsyncSession, vault_id: UUID, quest_id: UUID
    ) -> list[EligibleDwellerRead]:
        """Dwellers who individually satisfy the quest's party-level requirement gates.

        Eligibility meets every per-individual threshold (LEVEL/ATTACK/STAT) independent of aggregate count; vault
        gates (ITEM/ROOM/DWELLER_COUNT/QUEST_COMPLETED) are checked on the start path, not here.
        """
        from app.utils.exceptions import ensure_found

        quest = await crud.quest_crud.get_or_none(db_session, quest_id)
        quest = ensure_found(quest, Quest, identifier=quest_id)

        await db_session.refresh(quest, ["quest_requirements"])

        dwellers = await crud.quest_crud.get_quest_eligible_dwellers(db_session, vault_id)

        return [
            EligibleDwellerRead(
                id=dweller.id,
                first_name=dweller.first_name,
                last_name=dweller.last_name,
                level=dweller.level,
                rarity=dweller.rarity,
            )
            for dweller in dwellers
            if all(individual_meets_requirement(dweller, req) for req in quest.quest_requirements)
        ]


quest_service = QuestService()
