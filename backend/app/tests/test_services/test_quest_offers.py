"""Read-path offer budget: a few next steps, deterministic and idempotent."""

import pytest
from sqlalchemy import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import QuestType, RequirementType
from app.core.game_config import game_config
from app.crud.quest import SCHEDULED_QUEST_TYPES
from app.models.quest import Quest
from app.models.quest_requirement import QuestRequirement
from app.models.room import Room
from app.models.vault_quest import VaultQuestCompletionLink
from app.services.progression.quests.offers import SINGLE_OFFER_SLOTS, STORY_OFFER_SLOTS_BY_OFFICE_TIER
from app.services.progression.quests.rotation import DAILY_COUNT, WEEKLY_COUNT
from app.services.progression.quests.service import quest_service
from app.tests.factory.rooms import create_overseers_office
from app.utils.quest_duration import STATE_QUEST_CATEGORIES
from app.utils.time import utcnow

pytestmark = pytest.mark.asyncio


def _base(**kw) -> dict:
    base = {
        "title": "Quest",
        "short_description": "Test",
        "long_description": "Offer budget fixture",
        "requirements": "None",
        "rewards": "10 caps",
    }
    return base | kw


async def _add_office(session: AsyncSession, vault_id, tier: int = 1) -> None:
    session.add(Room(**create_overseers_office(tier=tier), vault_id=vault_id))
    await session.commit()


async def _quest(
    session: AsyncSession,
    title: str,
    *,
    chain_id: str | None = None,
    chain_order: int = 0,
    quest_type: QuestType = QuestType.SIDE,
    requirements: tuple[tuple[RequirementType, dict], ...] = (),
) -> Quest:
    quest = Quest(
        **_base(title=title, chain_id=chain_id, chain_order=chain_order, quest_type=quest_type),
    )
    session.add(quest)
    await session.commit()
    await session.refresh(quest)
    for requirement_type, requirement_data in requirements:
        session.add(
            QuestRequirement(
                quest_id=quest.id,
                requirement_type=requirement_type,
                requirement_data=requirement_data,
                is_mandatory=True,
            )
        )
    if requirements:
        await session.commit()
    return quest


async def _chain(session: AsyncSession, chain_id: str, *, chapters: int = 2, level: int = 0) -> list[Quest]:
    requirements = ((RequirementType.LEVEL, {"level": level}),) if level else ()
    return [
        await _quest(
            session,
            f"{chain_id} chapter {order}",
            chain_id=chain_id,
            chain_order=order,
            requirements=requirements,
        )
        for order in range(1, chapters + 1)
    ]


async def _visible(session: AsyncSession, vault_id, quest: Quest, **fields) -> None:
    fields.setdefault("is_visible", True)
    session.add(VaultQuestCompletionLink(vault_id=vault_id, quest_id=quest.id, **fields))
    await session.commit()


async def _reads(session: AsyncSession, vault_id) -> list:
    return list(await quest_service.get_quests_for_vault(session, vault_id, 0, 500))


def _chain_cards(reads) -> list:
    return [read for read in reads if read.is_visible and read.chain_id is not None]


def _single_cards(reads) -> list:
    return [
        read
        for read in reads
        if read.is_visible
        and read.chain_id is None
        and read.quest_type not in SCHEDULED_QUEST_TYPES
        and read.quest_category not in STATE_QUEST_CATEGORIES
    ]


async def test_current_chapter_follows_authored_order_not_insertion_order(async_session: AsyncSession, vault) -> None:
    """A reseeded chain can insert its chapters out of order; the offer must not follow that."""
    await _add_office(async_session, vault.id, tier=1)
    second = await _quest(async_session, "out-of-order chapter 2", chain_id="reseeded", chain_order=2)
    await _quest(async_session, "out-of-order chapter 1", chain_id="reseeded", chain_order=1)
    await _visible(async_session, vault.id, second, is_visible=False)

    reads = await _reads(async_session, vault.id)
    cards = [read for read in reads if read.is_visible and read.chain_id == "reseeded"]

    assert len(cards) == 1
    assert cards[0].chain_order == 1


async def test_tier_one_office_offers_two_chain_chapters_and_one_single(async_session: AsyncSession, vault) -> None:
    await _add_office(async_session, vault.id, tier=1)
    for chain_id in ("alpha", "beta", "gamma"):
        await _chain(async_session, chain_id)
    singles = [await _quest(async_session, f"Single {name}") for name in ("A", "B", "C")]
    for name in ("Daily 0", "Daily 1", "Daily 2"):
        await _visible(async_session, vault.id, await _quest(async_session, name, quest_type=QuestType.DAILY))
    await _visible(async_session, vault.id, await _quest(async_session, "Weekly", quest_type=QuestType.REPEATABLE))

    reads = await _reads(async_session, vault.id)
    chain_cards = _chain_cards(reads)
    single_cards = _single_cards(reads)

    assert len(chain_cards) == STORY_OFFER_SLOTS_BY_OFFICE_TIER[1]
    assert {read.chain_order for read in chain_cards} == {1}
    assert len(single_cards) == SINGLE_OFFER_SLOTS
    assert single_cards[0].id == singles[0].id
    # The screen total is the budgeted cards plus the always-there scheduler layer.
    assert sum(read.is_visible for read in reads) == (
        STORY_OFFER_SLOTS_BY_OFFICE_TIER[1] + SINGLE_OFFER_SLOTS + DAILY_COUNT + WEEKLY_COUNT
    )


async def test_next_chain_chapter_replaces_the_current_offer_without_growing_the_queue(
    async_session: AsyncSession, vault
) -> None:
    await _add_office(async_session, vault.id)
    chapters = await _chain(async_session, "alpha", chapters=2)
    await _quest(async_session, "Single A")

    before = await _reads(async_session, vault.id)
    before_by_id = {read.id: read for read in before}
    assert before_by_id[chapters[0].id].is_visible is True
    assert before_by_id[chapters[1].id].is_visible is False
    before_offers = [read for read in before if read.is_visible and not read.is_completed]

    link = await crud.quest_crud.get_link(async_session, quest_id=chapters[0].id, vault_id=vault.id)
    link.is_completed = True
    await async_session.commit()
    after = await _reads(async_session, vault.id)
    after_by_id = {read.id: read for read in after}
    after_offers = [read for read in after if read.is_visible and not read.is_completed]

    assert after_by_id[chapters[1].id].is_visible is True
    # Completed history keeps its card (the invariant), but it is not an offer any more.
    assert after_by_id[chapters[0].id].is_visible is True
    assert len(after_offers) == len(before_offers)


async def test_completing_the_visible_single_advances_the_queue(async_session: AsyncSession, vault) -> None:
    await _add_office(async_session, vault.id)
    chapter = (await _chain(async_session, "alpha", chapters=2))[0]
    first = await _quest(async_session, "Single A")
    second = await _quest(async_session, "Single B")

    before_by_id = {read.id: read for read in await _reads(async_session, vault.id)}
    assert before_by_id[first.id].is_visible is True
    assert before_by_id[second.id].is_visible is False
    assert before_by_id[chapter.id].is_visible is True

    link = await crud.quest_crud.get_link(async_session, quest_id=first.id, vault_id=vault.id)
    link.is_completed = True
    await async_session.commit()
    after_by_id = {read.id: read for read in await _reads(async_session, vault.id)}

    assert after_by_id[second.id].is_visible is True
    assert after_by_id[second.id].is_locked is False
    assert after_by_id[chapter.id].is_visible is True


async def test_in_flight_single_holds_the_only_single_slot(async_session: AsyncSession, vault) -> None:
    await _add_office(async_session, vault.id)
    chapter = (await _chain(async_session, "alpha", chapters=2))[0]
    flying = await _quest(async_session, "Single A")
    queued = await _quest(async_session, "Single B")

    before_by_id = {read.id: read for read in await _reads(async_session, vault.id)}
    assert before_by_id[flying.id].is_visible is True
    link = await crud.quest_crud.get_link(async_session, quest_id=flying.id, vault_id=vault.id)
    link.started_at = utcnow()
    link.duration_minutes = 60
    await async_session.commit()

    after_by_id = {read.id: read for read in await _reads(async_session, vault.id)}
    assert after_by_id[flying.id].is_visible is True
    assert after_by_id[queued.id].is_visible is False
    assert after_by_id[chapter.id].is_visible is True


async def test_in_flight_chain_chapter_survives_unmet_requirements(async_session: AsyncSession, vault) -> None:
    await _add_office(async_session, vault.id)
    chapters = await _chain(async_session, "alpha", chapters=2, level=50)
    await _visible(async_session, vault.id, chapters[0])
    link = await crud.quest_crud.get_link(async_session, quest_id=chapters[0].id, vault_id=vault.id)
    link.started_at = utcnow()
    link.duration_minutes = 60
    await async_session.commit()

    by_id = {read.id: read for read in await _reads(async_session, vault.id)}
    assert by_id[chapters[0].id].is_visible is True
    assert by_id[chapters[0].id].is_locked is False


async def test_tier_three_office_offers_four_chain_chapters(async_session: AsyncSession, vault) -> None:
    await _add_office(async_session, vault.id, tier=3)
    for chain_id in ("alpha", "beta", "gamma", "delta", "epsilon", "zeta"):
        await _chain(async_session, chain_id)
    reads = await _reads(async_session, vault.id)
    chain_cards = _chain_cards(reads)
    assert len(chain_cards) == STORY_OFFER_SLOTS_BY_OFFICE_TIER[3]
    assert {read.chain_order for read in chain_cards} == {1}


async def test_scheduled_quest_visibility_is_unchanged_by_the_budget(async_session: AsyncSession, vault) -> None:
    await _add_office(async_session, vault.id)
    await _chain(async_session, "alpha")
    daily_visible = [await _quest(async_session, f"Daily {i}", quest_type=QuestType.DAILY) for i in range(3)]
    daily_hidden = await _quest(async_session, "Daily hidden", quest_type=QuestType.DAILY)
    weekly = await _quest(async_session, "Weekly", quest_type=QuestType.REPEATABLE)
    for quest in daily_visible:
        await _visible(async_session, vault.id, quest)
    await _visible(async_session, vault.id, daily_hidden, is_visible=False)
    await _visible(async_session, vault.id, weekly)

    by_id = {read.id: read for read in await _reads(async_session, vault.id)}
    assert all(by_id[quest.id].is_visible for quest in daily_visible)
    assert by_id[daily_hidden.id].is_visible is False
    assert by_id[weekly.id].is_visible is True


async def test_second_read_flips_no_visibility(async_session: AsyncSession, vault) -> None:
    await _add_office(async_session, vault.id)
    for chain_id in ("alpha", "beta", "gamma"):
        await _chain(async_session, chain_id)
    await _quest(async_session, "Single A")
    await _quest(async_session, "Single B")
    await _visible(async_session, vault.id, await _quest(async_session, "Daily", quest_type=QuestType.DAILY))

    await _reads(async_session, vault.id)
    before = await _visibility_snapshot(async_session, vault.id)
    reads = await _reads(async_session, vault.id)
    after = await _visibility_snapshot(async_session, vault.id)

    assert after == before
    assert {read.id for read in reads if read.is_visible} == {
        quest_id for quest_id, visible in before.items() if visible
    }


async def test_completed_chains_do_not_consume_story_slots(async_session: AsyncSession, vault) -> None:
    """A finished chain keeps its cards but offers nothing, so it must not hold an office slot."""
    await _add_office(async_session, vault.id, tier=1)
    finished = [await _chain(async_session, chain_id) for chain_id in ("alpha", "beta")]
    await _chain(async_session, "gamma")
    await _reads(async_session, vault.id)  # first read backfills the link rows
    done = [chapter for chapters in finished for chapter in chapters]
    for chapter in done:
        link = await crud.quest_crud.get_link(async_session, quest_id=chapter.id, vault_id=vault.id)
        link.is_completed = True
    await async_session.commit()

    reads = await _reads(async_session, vault.id)
    offered = [read for read in _chain_cards(reads) if not read.is_completed]

    assert [read.chain_id for read in offered] == ["gamma"]
    assert [read.chain_order for read in offered] == [1]
    # History still shows: the slot is freed, the finished cards are not hidden.
    assert {read.id for read in reads if read.is_completed} == {chapter.id for chapter in done}


async def test_unrevealed_chapter_does_not_offer_the_next_one(async_session: AsyncSession, vault) -> None:
    """Chapter 2 must not stand in for a chapter 1 that sits outside the reveal window."""
    await _add_office(async_session, vault.id, tier=1)
    first = await _quest(
        async_session,
        "alpha chapter 1",
        chain_id="alpha",
        chain_order=1,
        requirements=((RequirementType.LEVEL, {"level": 50}),),
    )
    second = await _quest(async_session, "alpha chapter 2", chain_id="alpha", chain_order=2)

    by_id = {read.id: read for read in await _reads(async_session, vault.id)}
    # Chapter 1 is outside the reveal window (absent); chapter 2 is present but unoffered.
    assert first.id not in by_id
    assert by_id[second.id].is_visible is False


async def test_unrevealed_single_is_never_offered(async_session: AsyncSession, vault) -> None:
    await _add_office(async_session, vault.id, tier=1)
    late = await _quest(async_session, "Single only", requirements=((RequirementType.LEVEL, {"level": 50}),))

    by_id = {read.id: read for read in await _reads(async_session, vault.id)}
    assert late.id not in by_id


async def _visibility_snapshot(session: AsyncSession, vault_id) -> dict:
    result = await session.execute(
        select(VaultQuestCompletionLink)
        .where(VaultQuestCompletionLink.vault_id == vault_id)
        .execution_options(populate_existing=True)
    )
    return {link.quest_id: link.is_visible for link in result.scalars().all()}


@pytest.mark.parametrize("enabled", [True, False])
async def test_a_playable_dungeon_does_not_wait_behind_ordinary_side_quests(
    async_session: AsyncSession, vault, monkeypatch, enabled: bool
) -> None:
    monkeypatch.setattr(game_config.features, "quest_dungeons", enabled)
    await _add_office(async_session, vault.id)
    await _quest(async_session, "A ordinary errand")
    await _quest(async_session, "B ordinary errand")
    await _quest(async_session, "Vault 789")
    await _quest(async_session, "Wonders of Nature")

    offered = {read.title for read in _single_cards(await _reads(async_session, vault.id))}

    # Turned off, a dungeon is an ordinary timed quest and takes its turn in the one queue.
    assert offered == ({"A ordinary errand", "Vault 789"} if enabled else {"A ordinary errand"})
