"""Quest offer budget: a handful of next steps instead of the whole catalog.

The original game paces quests the way a vault grows: blue single-stage quests are a queue
with one card at a time, a story chain reveals only its current chapter, and the Overseer's
Office decides how many chains may be active. Our catalog is already that size, so a new
office used to dump every row on the player at once.

Pure decision layer: the read path persists the returned ``is_visible``. Scheduler-owned
quests (daily/weekly/event) and state objectives are absent from the result so their owners
keep full control of their visibility.
"""

import operator
from collections import defaultdict
from collections.abc import Callable, Collection, Mapping, Sequence
from uuid import UUID

from app.crud.quest import SCHEDULED_QUEST_TYPES
from app.schemas.quest import QuestRead
from app.utils.quest_duration import STATE_QUEST_CATEGORIES

# Two next steps at the first office tier, growing with the same 1/2/3 capacity as timed slots.
STORY_OFFER_SLOTS_BY_OFFICE_TIER = {1: 2, 2: 3, 3: 4}
# The original's blue-quest queue: one card, never a list. Playable dungeons queue separately with the same budget, or
# they would wait behind dozens of ordinary quests.
SINGLE_OFFER_SLOTS = 1


def _in_flight(quest_read: QuestRead | None) -> bool:
    """A party is away, coming back, or has unclaimed prizes.

    A claimed quest keeps ``started_at`` forever, so completion has to be excluded or a
    finished chapter would hold its chain's slot for good.
    """
    if quest_read is None or quest_read.is_completed:
        return False
    return quest_read.started_at is not None or quest_read.return_started_at is not None or quest_read.is_reward_ready


def _chapter_key(quest_read: QuestRead) -> tuple[int, str, str]:
    """Stable chapter order: authored order, then title, then id for ties."""
    return (quest_read.chain_order, quest_read.title, str(quest_read.id))


def _current_chapter(
    chapters: Sequence[QuestRead], links: Mapping[UUID, QuestRead], completed_quest_ids: set[UUID]
) -> QuestRead | None:
    """The one chapter a chain offers: the in-flight one, else the lowest unfinished.

    Authored order decides, not read order: a reseeded chain can hold its chapters in any row
    order and the offer must still be chapter one.
    """
    in_flight = [chapter for chapter in chapters if _in_flight(links.get(chapter.id))]
    if in_flight:
        return min(in_flight, key=_chapter_key)
    unfinished = [chapter for chapter in chapters if chapter.id not in completed_quest_ids]
    return min(unfinished, key=_chapter_key, default=None)


def _revealed(chapter: QuestRead, level_bar: Callable[[QuestRead], int], reveal_threshold: int | None) -> bool:
    """Whether the chapter sits inside the reveal window; no window when the threshold is None."""
    return reveal_threshold is None or level_bar(chapter) <= reveal_threshold


def select_visible_quests(
    quests: Sequence[QuestRead],
    links: Mapping[UUID, QuestRead],
    completed_quest_ids: set[UUID],
    office_tier: int | None,
    level_bar: Callable[[QuestRead], int],
    reveal_threshold: int | None = None,
    dungeon_ids: Collection[UUID] = (),
) -> dict[UUID, bool]:
    """Desired ``is_visible`` per budgeted quest, deterministic for a given vault state.

    In-flight, returning, reward-ready and completed cards always stay visible: a prerequisite
    can be lost after dispatch, and hiding an active quest would strand a party with no way to
    see or claim it.

    ``reveal_threshold`` applies to the chapter a chain is about to offer, decided on the whole
    chain: narrowing the list first would make a later chapter look like the current one.
    """
    budgeted = [
        quest
        for quest in quests
        if quest.quest_type not in SCHEDULED_QUEST_TYPES and quest.quest_category not in STATE_QUEST_CATEGORIES
    ]
    visible = {quest.id: False for quest in budgeted}
    chains: dict[str, list[QuestRead]] = defaultdict(list)
    singles: list[QuestRead] = []
    for quest in budgeted:
        if quest.chain_id is None:
            singles.append(quest)
        else:
            chains[quest.chain_id].append(quest)
        if quest.is_completed or _in_flight(links.get(quest.id)):
            visible[quest.id] = True

    active: list[tuple[str, list[QuestRead], QuestRead]] = []
    unstarted: list[tuple[str, list[QuestRead], QuestRead]] = []
    for chain_id, chapters in chains.items():
        current = _current_chapter(chapters, links, completed_quest_ids)
        # A finished chain offers nothing, and a chapter outside the reveal window is never
        # shown: neither may hold a slot that an offerable chain needs.
        if current is None:
            continue
        if not _in_flight(links.get(current.id)) and not _revealed(current, level_bar, reveal_threshold):
            continue
        live = any(_in_flight(links.get(chapter.id)) for chapter in chapters)
        progressed = any(chapter.id in completed_quest_ids for chapter in chapters)
        (active if live or progressed else unstarted).append((chain_id, chapters, current))

    # Progressed chains keep their slot first; chain id is the stable authoring identity
    # because the display name is not persisted on quest rows.
    story_slots = STORY_OFFER_SLOTS_BY_OFFICE_TIER.get(office_tier or 0, 0)
    active.sort(key=operator.itemgetter(0))
    unstarted.sort(key=lambda item: (level_bar(item[2]), item[0]))
    offered = active[:story_slots] + unstarted[: max(0, story_slots - len(active))]
    for _, _, current in offered:
        visible[current.id] = True

    # A blue queue advances only through unfinished quests; an in-flight one holds its queue's slot.
    for queue in (
        [quest for quest in singles if quest.id not in dungeon_ids],
        [quest for quest in singles if quest.id in dungeon_ids],
    ):
        if any(_in_flight(links.get(quest.id)) for quest in queue):
            continue
        ordered = sorted(
            (
                quest
                for quest in queue
                if quest.id not in completed_quest_ids and _revealed(quest, level_bar, reveal_threshold)
            ),
            key=lambda quest: (level_bar(quest), quest.title, str(quest.id)),
        )
        for chosen in ordered[:SINGLE_OFFER_SLOTS]:
            visible[chosen.id] = True
    return visible
