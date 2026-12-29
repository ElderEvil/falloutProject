from collections import defaultdict
from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import case, update
from sqlalchemy.orm import selectinload
from sqlmodel import col, func, or_, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import QuestDungeonStatus, QuestType, RequirementType
from app.core.game_config import game_config
from app.crud.base import CRUDBase
from app.crud.mixins import CompletionMixin
from app.crud.vault_mixin import VaultActionsMixin
from app.models import Vault
from app.models.dweller import Dweller
from app.models.quest import Quest
from app.models.quest_requirement import QuestRequirement
from app.models.quest_reward import QuestReward
from app.models.vault_quest import QuestDungeonRun, VaultQuestCompletionLink
from app.schemas.quest import (
    QuestCreate,
    QuestEncounterRead,
    QuestRead,
    QuestRequirementRead,
    QuestRewardRead,
    QuestUpdate,
)
from app.utils.combat import total_combat_power
from app.utils.dweller_availability import DwellerAction, available_dweller_conditions, purposeful_action_error
from app.utils.encounter import mandatory_party_floor, quest_encounter_profile
from app.utils.quest_duration import (
    STATE_QUEST_CATEGORIES,
    effective_quest_duration_minutes,
    quest_duration_range,
    resolve_quest_duration_minutes,
)
from app.utils.quest_rush import remaining_rush_minutes, rush_price_bottles
from app.utils.time import utcnow

# Scheduler-owned quests: rotation owns daily/weekly visibility, and event questlines stay
# hidden until the seasonal scheduler ships. The lazy read-path backfill must not reveal them.
SCHEDULED_QUEST_TYPES = frozenset({QuestType.DAILY, QuestType.REPEATABLE, QuestType.EVENT})


def _previous_quest_id(quest: Quest, requirements: list[QuestRequirement]) -> UUID | str | None:
    """Return a quest's explicit or requirement-derived chain predecessor."""
    if quest.previous_quest_id:
        return quest.previous_quest_id
    return next(
        (
            requirement.requirement_data.get("quest_id")
            for requirement in requirements
            if requirement.is_mandatory
            and requirement.requirement_type == RequirementType.QUEST_COMPLETED
            and requirement.requirement_data.get("quest_id")
        ),
        None,
    )


async def _batch_load_quest_details(
    db_session: AsyncSession,
    quest_ids: list[UUID],
) -> tuple[dict[UUID, list[QuestRequirement]], dict[UUID, list[QuestReward]]]:
    """Batch load requirements and rewards for multiple quests in 2 queries."""
    reqs_by_quest: dict[UUID, list[QuestRequirement]] = defaultdict(list)
    if quest_ids:
        req_stmt = select(QuestRequirement).where(QuestRequirement.quest_id.in_(quest_ids))
        req_result = await db_session.execute(req_stmt)
        for req in req_result.scalars().all():
            reqs_by_quest[req.quest_id].append(req)

    rewards_by_quest: dict[UUID, list[QuestReward]] = defaultdict(list)
    if quest_ids:
        rew_stmt = select(QuestReward).where(QuestReward.quest_id.in_(quest_ids))
        rew_result = await db_session.execute(rew_stmt)
        for rew in rew_result.scalars().all():
            rewards_by_quest[rew.quest_id].append(rew)

    return reqs_by_quest, rewards_by_quest


def _encounter_for_read(quest: Quest, requirements: Sequence[QuestRequirement]) -> QuestEncounterRead | None:
    """The thresholds ``QuestService._danger_snapshot`` will band the party against at start."""
    profile = quest_encounter_profile(
        quest.quest_category, quest.chain_id, quest.chain_order, requirements, quest.danger
    )
    if profile is None:
        return None
    # Power comes from the strongest profile; the floor from every gate start enforces.
    return QuestEncounterRead(
        min_party=max(profile.min_party, mandatory_party_floor(requirements)),
        required_power=profile.required_power,
        complete_power=profile.complete_power,
    )


def _build_quest_read(
    quest: Quest, requirements: Sequence[QuestRequirement], rewards: Sequence[QuestReward]
) -> QuestRead:
    """Global quest read schema; vault fields keep their defaults."""
    duration = effective_quest_duration_minutes(
        resolve_quest_duration_minutes(quest_duration_range(quest), by_party=False), quest_type=quest.quest_type
    )
    return QuestRead(
        **quest.model_dump(exclude={"duration_minutes"}),
        duration_minutes=duration,
        estimated_duration_minutes=duration,
        quest_requirements=[QuestRequirementRead(**req.model_dump(exclude={"quest_id"})) for req in requirements]
        or None,
        quest_rewards=[QuestRewardRead(**rew.model_dump(exclude={"quest_id"})) for rew in rewards] or None,
        encounter=_encounter_for_read(quest, requirements),
    )


def _rush_price_for_read(
    quest: Quest, link: VaultQuestCompletionLink | None, *, now: datetime | None = None
) -> int | None:
    """The server's quote for rushing this quest now, or None when a rush would be refused.

    This mirrors ``QuestService._reject_unrushable`` and the price it computes in
    ``rush_quest`` (same duration source, same helpers), so the number a client labels
    the button with is the number the rush actually charges. None when the feature is
    off, the link is missing or its leg is over, there is no timed window, or the
    effective duration is outside the rushable band.
    """
    config = game_config.nuka_rush
    if not config.enabled or link is None:
        return None
    if link.is_completed or link.is_reward_ready or link.started_at is None:
        return None
    duration = link.duration_minutes if link.duration_minutes is not None else quest.duration_minutes
    if not duration or duration <= 0 or duration > config.max_duration_minutes:
        return None
    remaining = remaining_rush_minutes(
        now=now or utcnow(),
        started_at=link.started_at,
        duration_minutes=duration,
        return_completes_at=link.return_completes_at,
    )
    return rush_price_bottles(remaining, config)


def _duration_for_party(
    quest: Quest,
    requirements: Sequence[QuestRequirement],
    party: Sequence[Dweller],
    *,
    office_tier: int | None,
) -> int:
    """Effective quest duration for a selected party; non-combat or flag-off lands on the midpoint."""
    by_party = game_config.features.quest_duration_by_party
    profile = (
        quest_encounter_profile(quest.quest_category, quest.chain_id, quest.chain_order, requirements, quest.danger)
        if by_party and party
        else None
    )
    party_power = total_combat_power(list(party)) if profile is not None else None
    selected = resolve_quest_duration_minutes(
        quest_duration_range(quest), party_power=party_power, profile=profile, by_party=by_party
    )
    return effective_quest_duration_minutes(selected, office_tier=office_tier, quest_type=quest.quest_type)


def _build_vault_quest_read(
    quest: Quest,
    link: VaultQuestCompletionLink | None,
    requirements: Sequence[QuestRequirement],
    rewards: Sequence[QuestReward],
    office_tier: int | None,
    party: Sequence[Dweller] = (),
) -> QuestRead:
    """Vault-scoped quest read: the global template plus this vault's link state."""
    base_duration = effective_quest_duration_minutes(
        resolve_quest_duration_minutes(quest_duration_range(quest), by_party=False),
        office_tier=office_tier,
        quest_type=quest.quest_type,
    )
    estimated_duration = _duration_for_party(quest, requirements, party, office_tier=office_tier)
    if link is not None and link.duration_minutes is not None:
        base_duration = link.duration_minutes
        estimated_duration = link.duration_minutes
    return QuestRead(
        id=quest.id,
        title=quest.title,
        short_description=quest.short_description,
        long_description=quest.long_description,
        requirements=quest.requirements,
        rewards=quest.rewards,
        quest_type=quest.quest_type,
        quest_category=quest.quest_category,
        chain_id=quest.chain_id,
        chain_order=quest.chain_order,
        danger=quest.danger,
        previous_quest_id=_previous_quest_id(quest, list(requirements)),
        next_quest_id=quest.next_quest_id,
        created_at=quest.created_at,
        updated_at=quest.updated_at,
        is_visible=link.is_visible if link else False,
        party_dweller_ids=[member.id for member in party] if link and link.started_at else None,
        is_completed=link.is_completed if link else False,
        is_reward_ready=link.is_reward_ready if link else False,
        started_at=link.started_at if link else None,
        return_started_at=link.return_started_at if link else None,
        return_completes_at=link.return_completes_at if link else None,
        completed_at=link.completed_at if link else None,
        granted_rewards=link.granted_rewards if link else None,
        rush_price_bottles=_rush_price_for_read(quest, link),
        encounter=_encounter_for_read(quest, requirements),
        duration_minutes=base_duration,
        estimated_duration_minutes=estimated_duration,
        quest_requirements=[
            QuestRequirementRead(
                id=req.id,
                requirement_type=req.requirement_type,
                requirement_data=req.requirement_data,
                is_mandatory=req.is_mandatory,
            )
            for req in requirements
        ],
        quest_rewards=[
            QuestRewardRead(
                id=rew.id,
                reward_type=rew.reward_type,
                reward_data=rew.reward_data,
                reward_chance=rew.reward_chance,
                item_data=rew.item_data,
            )
            for rew in rewards
        ],
    )


class CRUDQuest(
    CRUDBase[Quest, QuestCreate, QuestUpdate], VaultActionsMixin[Vault], CompletionMixin[VaultQuestCompletionLink]
):
    def __init__(self, model: type[Quest], link_model: type[VaultQuestCompletionLink]):
        super().__init__(model)
        self.link_model = link_model

    async def get_multi(
        self, db_session: AsyncSession, skip: int = 0, limit: int = 100, include_deleted: bool = False
    ) -> Sequence[QuestRead]:
        """Get all quests without vault-specific data."""
        query = select(Quest).offset(skip).limit(limit).order_by(Quest.id)
        response = await db_session.execute(query)
        quests = response.scalars().all()

        _ = include_deleted

        quest_ids = [q.id for q in quests]
        reqs_by_quest, rewards_by_quest = await _batch_load_quest_details(db_session, quest_ids)

        return [
            _build_quest_read(quest, reqs_by_quest.get(quest.id, []), rewards_by_quest.get(quest.id, []))
            for quest in quests
        ]

    async def build_read(self, db_session: AsyncSession, quest: Quest) -> QuestRead:
        """Build the read schema from a flushed quest, before the caller commits."""
        reqs_by_quest, rewards_by_quest = await _batch_load_quest_details(db_session, [quest.id])
        return _build_quest_read(quest, reqs_by_quest.get(quest.id, []), rewards_by_quest.get(quest.id, []))

    async def get_read(self, db_session: AsyncSession, quest_id: UUID) -> QuestRead:
        """One global quest with its requirements and rewards for the read schema."""
        return await self.build_read(db_session, await self.get(db_session, quest_id))

    async def get_read_for_vault(
        self, db_session: AsyncSession, *, quest_id: UUID, vault_id: UUID, office_tier: int | None = None
    ) -> QuestRead | None:
        """One quest read with this vault's link state; None when the vault has no link."""
        link = await self.get_link(db_session, quest_id=quest_id, vault_id=vault_id)
        if link is None:
            return None
        quest = await self.get(db_session, quest_id)
        reqs_by_quest, rewards_by_quest = await _batch_load_quest_details(db_session, [quest.id])
        from app.crud.team import team_crud

        party = await team_crud.get_quest_team_dwellers(db_session, quest_id, vault_id)
        return _build_vault_quest_read(
            quest, link, reqs_by_quest.get(quest.id, []), rewards_by_quest.get(quest.id, []), office_tier, party
        )

    async def get_multi_for_vault(
        self, *, db_session: AsyncSession, skip: int, limit: int, vault_id: UUID, office_tier: int | None = None
    ) -> Sequence[QuestRead]:
        existing_link_query = select(self.link_model.quest_id).where(self.link_model.vault_id == vault_id)
        missing_quests_query = select(Quest).where(~Quest.id.in_(existing_link_query))
        missing_quests = (await db_session.execute(missing_quests_query)).scalars().all()

        visibility = {quest.id: quest.quest_type not in SCHEDULED_QUEST_TYPES for quest in missing_quests}
        if visibility:
            # Backfill only: vault-first lock order; the conflict no-op covers concurrent links.
            await db_session.execute(select(Vault).where(Vault.id == vault_id).with_for_update())
            await self.insert_links_if_absent(db_session, vault_id, visibility)
            # Commit releases the vault lock whether or not the insert left work.
            await db_session.commit()

        query = select(Quest).join(self.link_model).where(self.link_model.vault_id == vault_id)
        query = query.order_by(Quest.id).offset(skip).limit(limit)
        response = await db_session.execute(query)
        quests = response.scalars().all()

        quest_ids = [q.id for q in quests]
        reqs_by_quest, rewards_by_quest = await _batch_load_quest_details(db_session, quest_ids)

        links_by_quest: dict[UUID, VaultQuestCompletionLink] = {}
        if quest_ids:
            link_stmt = (
                select(self.link_model)
                .where(
                    self.link_model.quest_id.in_(quest_ids),
                    self.link_model.vault_id == vault_id,
                )
                .execution_options(populate_existing=True)
            )
            link_result = await db_session.execute(link_stmt)
            links_by_quest = {link.quest_id: link for link in link_result.scalars().all()}

        party_by_quest: dict[UUID, list[Dweller]] = {}
        if quest_ids:
            from app.crud.team import team_crud

            party_by_quest = await team_crud.get_quest_team_dwellers_by_quest(
                db_session, vault_id=vault_id, quest_ids=quest_ids
            )

        return [
            _build_vault_quest_read(
                quest,
                links_by_quest.get(quest.id),
                reqs_by_quest.get(quest.id, []),
                rewards_by_quest.get(quest.id, []),
                office_tier,
                party_by_quest.get(quest.id, []),
            )
            for quest in quests
        ]

    @staticmethod
    async def create_quest(db_session: AsyncSession, quest_data: QuestCreate) -> Quest:
        quest = Quest(
            title=quest_data.title,
            description=quest_data.description,
            short_description=quest_data.short_description,
            long_description=quest_data.long_description,
            requirements=quest_data.requirements,
            rewards=quest_data.rewards,
        )
        db_session.add(quest)
        await db_session.commit()
        await db_session.refresh(quest)
        return quest

    async def mark_completed(
        self, db_session: AsyncSession, *, quest_id: UUID, vault_id: UUID
    ) -> VaultQuestCompletionLink:
        """Lock and claim a quest link before its rewards settle (persistence only)."""
        link = await self._mark_as_complete(db_session=db_session, vault_id=vault_id, quest_entity_id=quest_id)
        link.completed_at = utcnow()
        return link

    async def get_started_state_objective_links(self, db_session: AsyncSession) -> list[VaultQuestCompletionLink]:
        """Started, incomplete, unclaimed links for building/population/training quests (backfill input)."""
        query = (
            select(VaultQuestCompletionLink)
            .join(Quest)
            .where(
                Quest.quest_category.in_(STATE_QUEST_CATEGORIES),
                VaultQuestCompletionLink.started_at.is_not(None),
                ~VaultQuestCompletionLink.is_completed,
                ~VaultQuestCompletionLink.is_reward_ready,
            )
        )
        return list((await db_session.execute(query)).scalars().all())

    async def dungeon_statuses(self, db: AsyncSession, vault_id: UUID) -> dict[UUID, QuestDungeonStatus]:
        query = select(QuestDungeonRun.quest_id, QuestDungeonRun.status).where(
            QuestDungeonRun.vault_id == vault_id, col(QuestDungeonRun.finished_at).is_(None)
        )
        return dict((await db.execute(query)).tuples().all())

    async def get_dungeon_run(self, db: AsyncSession, link: VaultQuestCompletionLink) -> QuestDungeonRun | None:
        if link.started_at is None or link.is_completed:
            return None
        # An older retreat cannot turn a later ordinary dispatch into a dungeon.
        query = (
            select(QuestDungeonRun)
            .where(
                QuestDungeonRun.vault_id == link.vault_id,
                QuestDungeonRun.quest_id == link.quest_id,
                or_(col(QuestDungeonRun.finished_at).is_(None), col(QuestDungeonRun.finished_at) >= link.started_at),
            )
            .order_by(col(QuestDungeonRun.created_at).desc())
            .limit(1)
            .execution_options(populate_existing=True)
        )
        return (await db.execute(query)).scalars().first()

    async def get_expired_party_links(
        self,
        db_session: AsyncSession,
        *,
        now: Any,
        expires_at: Any,
        vault_id: UUID | None = None,
    ) -> list[VaultQuestCompletionLink]:
        """Started, unfinished links whose quest duration has elapsed, optionally per vault.

        Return-leg links are excluded: their work window has passed and the return window is
        owned by the arrival pass.
        """
        conditions = [
            ~VaultQuestCompletionLink.is_completed,
            ~VaultQuestCompletionLink.is_reward_ready,
            VaultQuestCompletionLink.started_at.isnot(None),
            VaultQuestCompletionLink.return_completes_at.is_(None),
            expires_at <= now,
            # Once the party reaches the door, only player actions can advance it.
            ~select(QuestDungeonRun.id)
            .where(
                QuestDungeonRun.quest_id == VaultQuestCompletionLink.quest_id,
                QuestDungeonRun.vault_id == VaultQuestCompletionLink.vault_id,
                col(QuestDungeonRun.finished_at).is_(None),
                col(QuestDungeonRun.status).in_([QuestDungeonStatus.WAITING, QuestDungeonStatus.PLAYING]),
            )
            .exists(),
        ]
        if vault_id is not None:
            conditions.append(VaultQuestCompletionLink.vault_id == vault_id)
        return list(
            (await db_session.execute(select(VaultQuestCompletionLink).join(Quest).where(*conditions))).scalars().all()
        )

    async def get_arrived_party_links(
        self,
        db_session: AsyncSession,
        *,
        now: Any,
        vault_id: UUID | None = None,
    ) -> list[VaultQuestCompletionLink]:
        """Returning links whose party has arrived home and is still unclaimed."""
        conditions = [
            ~VaultQuestCompletionLink.is_completed,
            ~VaultQuestCompletionLink.is_reward_ready,
            VaultQuestCompletionLink.return_completes_at.isnot(None),
            VaultQuestCompletionLink.return_completes_at <= now,
        ]
        if vault_id is not None:
            conditions.append(VaultQuestCompletionLink.vault_id == vault_id)
        return list((await db_session.execute(select(VaultQuestCompletionLink).where(*conditions))).scalars().all())

    async def count_active_timed_quests(self, db_session: AsyncSession, vault_id: UUID) -> int:
        """Timed missions occupy a slot until the returning party is ready to claim."""
        result = await db_session.execute(
            select(func.count())
            .select_from(VaultQuestCompletionLink)
            .join(Quest, Quest.id == VaultQuestCompletionLink.quest_id)
            .where(
                VaultQuestCompletionLink.vault_id == vault_id,
                VaultQuestCompletionLink.started_at.isnot(None),
                ~VaultQuestCompletionLink.is_completed,
                ~VaultQuestCompletionLink.is_reward_ready,
                func.coalesce(VaultQuestCompletionLink.duration_minutes, Quest.duration_minutes) > 0,
                or_(Quest.quest_category.is_(None), Quest.quest_category.notin_(STATE_QUEST_CATEGORIES)),
            )
        )
        return result.scalar_one()

    async def get_link_for_update(
        self, db_session: AsyncSession, *, quest_id: UUID, vault_id: UUID
    ) -> VaultQuestCompletionLink | None:
        """One quest link locked FOR UPDATE (return/finalize serialization).

        populate_existing refreshes the identity-map instance so callers revalidate against
        committed state, not a stale in-session copy.
        """
        result = await db_session.execute(
            select(VaultQuestCompletionLink)
            .where(
                VaultQuestCompletionLink.quest_id == quest_id,
                VaultQuestCompletionLink.vault_id == vault_id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalars().one_or_none()

    async def get_completed_quest_ids(self, db_session: AsyncSession, vault_id: UUID) -> set[UUID]:
        """IDs of quests the vault has completed."""
        result = await db_session.execute(
            select(VaultQuestCompletionLink.quest_id).where(
                VaultQuestCompletionLink.vault_id == vault_id,
                VaultQuestCompletionLink.is_completed.is_(True),
            )
        )
        return set(result.scalars().all())

    async def get_rotation_candidates(self, db_session: AsyncSession, quest_type: QuestType) -> list[Quest]:
        """Scheduler pool for one quest type: requirements eager-loaded, stable order."""
        result = await db_session.execute(
            select(Quest)
            .options(selectinload(Quest.quest_requirements))
            .where(Quest.quest_type == quest_type)
            .order_by(Quest.id)
        )
        return list(result.scalars().all())

    async def get_links_for_quest_ids(
        self, db_session: AsyncSession, vault_id: UUID, quest_ids: list[UUID]
    ) -> list[VaultQuestCompletionLink]:
        """The vault's links for the supplied quests, for in-place rotation resets."""
        if not quest_ids:
            return []
        result = await db_session.execute(
            select(VaultQuestCompletionLink).where(
                VaultQuestCompletionLink.vault_id == vault_id,
                VaultQuestCompletionLink.quest_id.in_(quest_ids),
            )
        )
        return list(result.scalars().all())

    async def get_multi_by_ids(self, db_session: AsyncSession, quest_ids: list[UUID]) -> list[Quest]:
        """Quests by ids with requirements/rewards eager-loaded."""
        if not quest_ids:
            return []
        result = await db_session.execute(
            select(Quest)
            .options(selectinload(Quest.quest_requirements), selectinload(Quest.quest_rewards))
            .where(Quest.id.in_(quest_ids))
        )
        return list(result.scalars().all())

    async def get_link(
        self, db_session: AsyncSession, *, quest_id: UUID, vault_id: UUID
    ) -> VaultQuestCompletionLink | None:
        """The vault's completion link for a quest, or None."""
        result = await db_session.execute(
            select(VaultQuestCompletionLink).where(
                VaultQuestCompletionLink.quest_id == quest_id,
                VaultQuestCompletionLink.vault_id == vault_id,
            )
        )
        return result.scalars().one_or_none()

    async def get_quest_eligible_dwellers(self, db_session: AsyncSession, vault_id: UUID) -> list[Dweller]:
        """Adult, unassigned dwellers of a vault eligible for quest assignment.

        Weapon/outfit/pet eager-loaded so ITEM/ATTACK/STAT gates evaluate without lazy IO; STAT
        gates resolve through effective_stat, which consumes the equipped pet's SPECIAL bonus.
        """
        result = await db_session.execute(
            select(Dweller)
            .options(selectinload(Dweller.weapon), selectinload(Dweller.outfit), selectinload(Dweller.pet))
            .where(Dweller.vault_id == vault_id, *available_dweller_conditions())
        )
        return [
            dweller
            for dweller in result.scalars().all()
            if purposeful_action_error(dweller, DwellerAction.EXPLORE) is None
        ]

    async def insert_links_if_absent(
        self, db_session: AsyncSession, vault_id: UUID, visibility: Mapping[UUID, bool]
    ) -> None:
        """Insert vault-quest links that do not exist yet; concurrent inserts conflict no-op.

        INSERT ... ON CONFLICT DO NOTHING makes the loser's insert a no-op instead of a
        unique-violation rollback, so the read-path backfill and rotation can race safely.
        Callers re-select afterwards to observe the surviving rows.
        """
        if not visibility:
            return
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        stmt = (
            pg_insert(VaultQuestCompletionLink)
            .values(
                [
                    {"vault_id": vault_id, "quest_id": quest_id, "is_visible": is_visible}
                    for quest_id, is_visible in visibility.items()
                ]
            )
            .on_conflict_do_nothing(index_elements=["vault_id", "quest_id"])
        )
        await db_session.execute(stmt)

    async def apply_visibility(self, db_session: AsyncSession, vault_id: UUID, visibility: Mapping[UUID, bool]) -> None:
        """Persist the offer budget's visibility decision for the links that change.

        The quest read decides visibility in Python (``services/progression/quests/offers.py``)
        but may not write SQL itself, so the verdict lands here. One ``UPDATE ... CASE`` flips
        the whole set: a vault-first lock keeps the same order as start and rotation, so a
        budget pass cannot race a dispatch into hiding an active quest, and the CASE keeps
        mixed true/false flips in a single statement instead of one per quest. The caller
        commits, like every other CRUD write.
        """
        if not visibility:
            return
        true_ids = [quest_id for quest_id, is_visible in visibility.items() if is_visible]
        # Same vault-first lock order as the backfill above and as start/rotation, so a budget
        # pass cannot race a dispatch into hiding a quest whose party is already away.
        await db_session.execute(select(Vault).where(Vault.id == vault_id).with_for_update())
        await db_session.execute(
            update(self.link_model)
            .where(
                self.link_model.vault_id == vault_id,
                self.link_model.quest_id.in_(list(visibility)),
            )
            .values(
                is_visible=case(
                    (self.link_model.quest_id.in_(true_ids), True),
                    else_=False,
                )
            )
            .execution_options(synchronize_session=False)
        )

    async def assign_to_vault(
        self,
        db_session: AsyncSession,
        quest_id: UUID,
        vault_id: UUID,
        *,
        is_visible: bool = True,
        commit: bool = True,
    ) -> VaultQuestCompletionLink:
        """Assign a quest to a vault, making it available for completion.

        ``commit=False`` stages the write for a service-side transaction owner; the
        standalone default keeps committing and refreshing as before.
        """
        # Vault-first lock order; the scheduler-pool eligibility rule lives in QuestService.
        await db_session.execute(select(Vault).where(Vault.id == vault_id).with_for_update())

        link = await self.get_link(db_session, quest_id=quest_id, vault_id=vault_id)
        if link is None:
            link = self.link_model(vault_id=vault_id, quest_id=quest_id)
            db_session.add(link)
        link.is_visible = is_visible
        if commit:
            await db_session.commit()
            await db_session.refresh(link)
        return link


quest_crud = CRUDQuest(Quest, VaultQuestCompletionLink)
