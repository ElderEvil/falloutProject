"""Quest availability: office gate, chain reveal, and the vault quest read assembly.

The read-path gate that the start path also consumes (via ``quest_service``) so they
can never disagree. Quest lifecycle — start, claim, complete — lives in ``service.py``.
"""

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from uuid import UUID

from sqlalchemy import inspect
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import RequirementType
from app.models.quest import Quest
from app.schemas.quest import QuestRead
from app.services.progression.quests.offers import select_visible_quests
from app.services.progression.quests.requirements import (
    VaultFacts,
    load_vault_facts,
    vault_missing_requirements,
    vault_requirement_states,
)

OFFICE_ROOM_TYPE = "overseers_office"
OFFICE_LOCK_REASON = "Requires Overseer's Office"
CHAIN_LOCK_REASON = "Requires completing a previous quest"
# Availability filtering happens before pagination, so the full vault quest set is fetched first.
_AVAILABLE_QUESTS_FETCH_LIMIT = 10_000
# A quest whose highest mandatory LEVEL gate is more than this many levels above the
# vault's max dweller level is hidden entirely (progressive reveal, like the real game).
REVEAL_MARGIN = 10


@dataclass
class QuestAvailability:
    """Whether a vault can start a quest, and why not when it cannot."""

    available: bool
    missing: list[str] = field(default_factory=list)
    lock_reason: str | None = None


def highest_mandatory_level_requirement(quest: QuestRead | Quest) -> int:
    """Highest mandatory LEVEL requirement of a quest (read or template), or 0 when none."""
    highest = 0
    for req in quest.quest_requirements or []:
        if req.requirement_type == RequirementType.LEVEL and req.is_mandatory:
            level = req.requirement_data.get("level")
            if isinstance(level, int):
                highest = max(highest, level)
    return highest


def _is_settled(quest_read: QuestRead) -> bool:
    """No live party and no claimable history left — only these can be hidden as unrevealed."""
    return (
        quest_read.started_at is None
        and quest_read.return_started_at is None
        and not quest_read.is_reward_ready
        and not quest_read.is_completed
    )


async def _chain_lock_reason(
    db_session: AsyncSession,
    previous_quest_id: UUID,
    resolve_quest: Callable[[UUID], Quest | None] | None,
) -> str:
    """Requirement-driven unlock feedback: name the predecessor, else the generic reason.

    ``resolve_quest`` avoids per-quest lookups on the batch read path (the caller
    already holds the vault quest map); a lone caller (the start path) falls back
    to one query only when no resolver is supplied.
    """
    predecessor = resolve_quest(previous_quest_id) if resolve_quest is not None else None
    if predecessor is None and resolve_quest is None:
        predecessor = await crud.quest_crud.get_or_none(db_session, previous_quest_id)
    if predecessor is not None:
        return f"Complete '{predecessor.title}' first"
    return CHAIN_LOCK_REASON


async def quest_availability(
    db_session: AsyncSession,
    vault_id: UUID,
    quest: Quest,
    *,
    has_office: bool | None = None,
    completed_quest_ids: set[UUID] | None = None,
    resolve_quest: Callable[[UUID], Quest | None] | None = None,
    facts: VaultFacts | None = None,
) -> QuestAvailability:
    """Whether a vault can start a quest: Office rule, chain predecessor, then mandatory requirements.

    This is the single source of truth for quest availability; both the vault quest
    read and the start path consume it so they can never disagree. The vault-level
    lookups can be passed in so a batch caller resolves them once instead of per quest;
    ``facts`` is the requirement snapshot, so a quest list evaluates every quest against
    one set of aggregate queries.
    """
    if has_office is None:
        has_office = await crud.room.has_room_type(db_session, vault_id, OFFICE_ROOM_TYPE)
    if not has_office:
        return QuestAvailability(available=False, lock_reason=OFFICE_LOCK_REASON)

    if completed_quest_ids is None:
        completed_quest_ids = (
            set(facts.completed_quest_ids)
            if facts is not None
            else await crud.quest_crud.get_completed_quest_ids(db_session, vault_id)
        )
    if quest.previous_quest_id is not None and quest.previous_quest_id not in completed_quest_ids:
        lock_reason = await _chain_lock_reason(db_session, quest.previous_quest_id, resolve_quest)
        return QuestAvailability(available=False, lock_reason=lock_reason)

    state = inspect(quest)
    if state is not None and "quest_requirements" in state.unloaded:
        await db_session.refresh(quest, ["quest_requirements"])
    if facts is None:
        facts = await load_vault_facts(db_session, vault_id)
    missing = await vault_missing_requirements(db_session, vault_id, quest, facts=facts)
    if missing:
        return QuestAvailability(available=False, missing=missing, lock_reason="; ".join(missing))

    return QuestAvailability(available=True)


async def get_quests_for_vault(
    db_session: AsyncSession,
    vault_id: UUID,
    skip: int = 0,
    limit: int = 100,
    available_only: bool = False,
) -> Sequence[QuestRead]:
    """Vault quest read: link state, the shared availability verdict, and the offer budget.

    The budget rewrites ``is_visible`` to a deterministic handful so the quest screen
    shows next steps instead of the whole catalog; the full row set is still paginated
    as before and the frontend filters on the flag. Only the budgeted links are written,
    and only when their value actually changes, so steady-state reads are idempotent.
    """
    office_tier = await crud.room.get_room_tier_by_name(db_session, vault_id, OFFICE_ROOM_TYPE)
    has_office = office_tier is not None
    quest_reads = await crud.quest_crud.get_multi_for_vault(
        db_session=db_session,
        vault_id=vault_id,
        skip=0,
        limit=_AVAILABLE_QUESTS_FETCH_LIMIT,
        office_tier=office_tier,
    )
    quests = await crud.quest_crud.get_multi_by_ids(db_session, [quest_read.id for quest_read in quest_reads])
    quest_by_id = {quest.id: quest for quest in quests}
    # One requirement snapshot for the whole list: every quest below is evaluated in Python
    # against these aggregate queries instead of re-querying per requirement per quest.
    facts = await load_vault_facts(db_session, vault_id)
    completed_quest_ids = set(facts.completed_quest_ids)
    reveal_threshold = facts.max_dweller_level + REVEAL_MARGIN

    # Quests outside the reveal window are skipped below anyway; keeping them out of the pool
    # stops a hidden quest from winning a slot and leaving the budget empty.
    offer_reads = [
        quest_read
        for quest_read in quest_reads
        if not (
            has_office
            and _is_settled(quest_read)
            and highest_mandatory_level_requirement(quest_read) > reveal_threshold
        )
    ]
    # The read already carries every link field the rules need, so selection stays in
    # Python and costs no extra query.
    links = {quest_read.id: quest_read for quest_read in offer_reads}
    desired = select_visible_quests(
        offer_reads, links, completed_quest_ids, office_tier, highest_mandatory_level_requirement
    )
    changed = {quest_id: value for quest_id, value in desired.items() if links[quest_id].is_visible != value}
    if changed:
        # The decision is Python, the write belongs to crud; one statement flips the set, the
        # commit releases the vault lock, and the next read's link query refreshes the rows.
        await crud.quest_crud.apply_visibility(db_session, vault_id, changed)
        await db_session.commit()
    for quest_read in quest_reads:
        if quest_read.id in desired:
            quest_read.is_visible = desired[quest_read.id]

    available_reads = []
    visible_reads = []
    for quest_read in quest_reads:
        quest = quest_by_id.get(quest_read.id)
        if quest is None:
            continue
        settled = _is_settled(quest_read)
        if settled and has_office and highest_mandatory_level_requirement(quest_read) > reveal_threshold:
            continue
        if not settled:
            quest_read.is_locked = False
            quest_read.lock_reason = None
        else:
            availability = await quest_availability(
                db_session,
                vault_id,
                quest,
                has_office=has_office,
                completed_quest_ids=completed_quest_ids,
                resolve_quest=quest_by_id.get,
                facts=facts,
            )
            # The offer budget reverses the old "list every startable quest" rule: a
            # settled quest outside the deterministic offer set is hidden, not shown
            # locked. The original game paced quests through a one-card blue queue and
            # sequential chain chapters, with capacity growing through the office.
            quest_read.is_locked = not availability.available or not quest_read.is_visible
            quest_read.lock_reason = availability.lock_reason or (
                "Not currently offered" if not quest_read.is_visible else None
            )
        # Per-row gate verdicts for the UI, from the same dispatch the gate used.
        if quest.quest_requirements:
            states = await vault_requirement_states(db_session, vault_id, quest, facts=facts)
            for requirement in quest_read.quest_requirements or []:
                if requirement.id in states:
                    requirement.is_met = states[requirement.id]
        visible_reads.append(quest_read)
        # /available lists startable offers only: unsettled links (active, returning,
        # reward-ready, completed) stay in the full list instead of displacing
        # startable offers from a page.
        if available_only and settled and quest_read.is_visible and not quest_read.is_locked:
            available_reads.append(quest_read)

    if available_only:
        return available_reads[skip : skip + limit]

    return visible_reads[skip : skip + limit]
