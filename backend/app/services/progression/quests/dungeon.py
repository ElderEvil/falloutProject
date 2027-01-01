"""Interactive quests. Travel and settlement stay with QuestService."""

import random
from collections.abc import Sequence
from functools import cache
from uuid import UUID

from pydantic import TypeAdapter
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import NotificationType, QuestType
from app.core.enums import QuestDungeonStatus as Status
from app.core.game_config import game_config
from app.crud.storage import storage as storage_crud
from app.models.dweller import Dweller
from app.models.quest import Quest
from app.models.vault_quest import QuestDungeonRun, VaultQuestCompletionLink
from app.options.identity_modifiers import effective_stat
from app.options.races import can_use_radaway
from app.schemas.expedition import NodeBranch, NodeOptionView, SiteNodeView, SiteRoom
from app.schemas.quest import DungeonAction, DungeonMember, QuestDungeonView, QuestRead, QuestSupplies
from app.services.catalog_service import EXPLORATION_DIR
from app.services.exploration.checks import roll_check, success_odds
from app.services.exploration.site_combat_service import combat_view, damage_per_turn, resolve_turn, room_combat
from app.services.notification_service import notification_service
from app.utils.dwellers import level_progress
from app.utils.exceptions import ResourceConflictException, ValidationException, ensure_found
from app.utils.quest_duration import quest_return_leg_minutes
from app.utils.radiation import apply_health_gain, radiation_removal_amount, stimpack_heal_amount
from app.utils.time import utcnow

# An encounter's total strength follows the quest's required level, whichever enemies share it: a minimum-level solo run is
# a gamble while a prepared party usually wins. Runs dispatched before levels were saved keep the old flat numbers.
ENEMY_HEALTH_PER_LEVEL = 6
ENEMY_DAMAGE_PER_TURN = 0.18  # Share of a minimum-level dweller's full health.
LEGACY_ENEMY_SCALES = (0.3, 0.12)


@cache
def _catalog() -> dict[str, list[SiteRoom]]:
    return TypeAdapter(dict[str, list[SiteRoom]]).validate_json((EXPLORATION_DIR / "quest_dungeons.json").read_bytes())


def is_dungeon(quest: Quest | QuestRead) -> bool:
    return game_config.features.quest_dungeons and quest.quest_type == QuestType.SIDE and quest.title in _catalog()


async def annotate_board(db: AsyncSession, vault_id: UUID, reads: Sequence[QuestRead]) -> None:
    active = [q for q in reads if q.started_at and not q.return_started_at and not q.is_completed]
    statuses = await crud.quest_crud.dungeon_statuses(db, vault_id) if active else {}
    for quest in reads:
        quest.can_pack_supplies = not quest.started_at and is_dungeon(quest)
        quest.dungeon_status = statuses.get(quest.id)
        if quest.dungeon_status in (Status.WAITING, Status.PLAYING):
            quest.rush_price_bottles = None


async def pack(db: AsyncSession, vault_id: UUID, quest: Quest, supplies: QuestSupplies | None) -> dict[str, int]:
    if not supplies or not (supplies.stimpaks or supplies.radaways):
        return {}
    if not is_dungeon(quest):
        raise ValidationException("This quest does not accept supplies")
    stock = await storage_crud.get_by_vault_for_update(db, vault_id)
    if not stock or stock.stimpack < supplies.stimpaks or stock.radaway < supplies.radaways:
        raise ValidationException("Not enough medical supplies in storage")
    stock.stimpack -= supplies.stimpaks
    stock.radaway -= supplies.radaways
    return supplies.model_dump()


async def unpack(db: AsyncSession, run: QuestDungeonRun) -> None:
    stock = await storage_crud.get_by_vault_for_update(db, run.vault_id)
    if not stock:
        raise ResourceConflictException("Missing vault storage")
    stock.stimpack += run.supplies.get("stimpaks", 0)
    stock.radaway += run.supplies.get("radaways", 0)
    run.supplies = {}


def _treat(run: QuestDungeonRun, party: list[Dweller], action: DungeonAction) -> None:
    member = next((d for d in party if d.id == action.fighter_id), None)
    key = action.action + "s"
    if not member or str(member.id) in run.flags.get("downed", []) or not run.supplies.get(key):
        raise ValidationException("Treatment unavailable")
    if action.action == "stimpak" and member.health < member.effective_max_health:
        member.health = apply_health_gain(member, stimpack_heal_amount(member.max_health))
    elif action.action == "radaway" and member.radiation and can_use_radaway(member):
        member.radiation -= radiation_removal_amount(member.radiation, member.max_health)
    else:
        raise ValidationException("Treatment would have no effect")
    run.supplies = {**run.supplies, key: run.supplies[key] - 1}
    run.flags = {**run.flags, "outcome": f"{member.first_name} used one {action.action}."}


def dispatch(
    db: AsyncSession, quest: Quest, vault_id: UUID, party_ids: list[UUID], packed: dict[str, int], *, level: int
) -> bool:
    if not is_dungeon(quest):
        return False
    rooms = _catalog()[quest.title]
    db.add(
        QuestDungeonRun(
            vault_id=vault_id,
            quest_id=quest.id,
            party_ids=[str(i) for i in party_ids],
            rooms=[room.model_dump(mode="json", exclude_defaults=True) for room in rooms],
            content_version=1,
            supplies=packed,
            flags={"level": level},
        )
    )
    return True


async def wait_at_destination(db: AsyncSession, run: QuestDungeonRun, quest: Quest) -> None:
    if run.status != Status.OUTBOUND:
        return
    run.status = Status.WAITING
    vault = await crud.vault.get(db, run.vault_id)
    await notification_service.create_and_send(
        db,
        vault.user_id,
        NotificationType.QUEST_COMPLETE,
        "Quest party arrived",
        f"Enter {quest.title} to guide the party through the rooms.",
        vault_id=run.vault_id,
        meta_data={
            "event": "quest_waiting",
            "quest_id": str(quest.id),
            "run_id": str(run.id),
            "phase": "waiting",
            "ready_to_claim": False,
        },
        commit=False,
    )


async def _party(db: AsyncSession, run: QuestDungeonRun, *, lock: bool) -> list[Dweller]:
    members = await crud.team_crud.get_quest_team_dwellers(db, run.quest_id, run.vault_id)
    if lock:
        members = await crud.dweller.get_many_for_update(db, [d.id for d in members])
    roster = {str(d.id): d for d in members if d.vault_id == run.vault_id and not d.is_dead}
    if roster.keys() != set(run.party_ids):
        raise ResourceConflictException("Quest party changed")
    return [roster[key] for key in run.party_ids]


def _leader(party: list[Dweller], stat: str) -> Dweller:
    return max(party, key=lambda d: effective_stat(d, stat))


def _view(run: QuestDungeonRun, party: list[Dweller]) -> QuestDungeonView:
    view = QuestDungeonView(
        run_id=run.id,
        status=run.status,
        party_ids=[UUID(i) for i in run.party_ids],
        room_index=run.room_cursor,
        room_total=len(run.rooms),
        turn=run.flags.get("turn", 0),
        supplies=run.supplies,
        members=[
            DungeonMember(
                id=d.id,
                name=d.display_name,
                health=0 if str(d.id) in run.flags.get("downed", []) else d.health,
                max_health=d.effective_max_health,
                radiation=d.radiation,
                accepts_radaway=can_use_radaway(d),
            )
            for d in party
        ]
        if run.status == Status.PLAYING
        else [],
        outcome=run.flags.get("outcome"),
    )
    if run.status != Status.PLAYING:
        return view
    room = SiteRoom.model_validate(run.rooms[run.room_cursor])
    node = room.node
    view.room_name = room.name
    view.room_flavor = room.flavor
    view.node = SiteNodeView(kind=node.kind, prompt=node.prompt)
    if combat := run.flags.get("combat"):
        view.combat_state = combat_view(combat, party)
        view.node = SiteNodeView(
            kind="combat", prompt="Defeat the enemies.", enemy_names=[e["name"] for e in combat["opponents"]]
        )
    elif node.kind == "trivia":
        question = node.trivia_questions[0]
        view.node.question = question.prompt
        view.node.question_id = question.id
        view.node.options = [NodeOptionView(id=o.id, label=o.label) for o in question.options]
    else:
        living = [d for d in party if str(d.id) not in run.flags.get("downed", [])]
        view.node.options = [
            NodeOptionView(
                id=o.id,
                label=o.label,
                stat=o.stat,
                difficulty=o.difficulty,
                success_odds=success_odds(effective_stat(_leader(living, o.stat), o.stat), o.difficulty),
            )
            for o in node.options
        ]
    return view


async def current_view(db: AsyncSession, vault_id: UUID, quest_id: UUID) -> QuestDungeonView | None:
    link = await crud.quest_crud.get_link(db, vault_id=vault_id, quest_id=quest_id)
    run = await crud.quest_crud.get_dungeon_run(db, link) if link else None
    if run is None:
        return None
    return _view(run, await _party(db, run, lock=False) if run.status == Status.PLAYING else [])


def _level_health(run: QuestDungeonRun) -> int | None:
    """Full health of an ordinary dweller at the quest's required level; None for a run saved without one."""
    level = run.flags.get("level")
    return level_progress(level)[0] if level else None


def _enemy_scales(run: QuestDungeonRun, room: SiteRoom) -> tuple[float, float]:
    health = _level_health(run)
    if health is None:
        return LEGACY_ENEMY_SCALES
    enemies = room_combat(room, None, 1, 1)["opponents"]
    # Three fighters also share the damage, so a bigger party meets tougher enemies.
    crowd = (len(run.party_ids) + 1) / 2
    return (
        ENEMY_HEALTH_PER_LEVEL * run.flags["level"] * crowd / sum(enemy["max_hp"] for enemy in enemies),
        ENEMY_DAMAGE_PER_TURN * health / damage_per_turn(sum(enemy["power"] for enemy in enemies)),
    )


def _trap_damage(run: QuestDungeonRun, branch: NodeBranch) -> int:
    """Authored trap damage is a percentage of full health at the quest's level."""
    damage = random.randint(branch.trap_damage_min or 0, branch.trap_damage_max or 0)
    return round(damage * (_level_health(run) or 100) / 100)


def _start_combat(run: QuestDungeonRun, room: SiteRoom, party: list[Dweller]) -> None:
    combat = room_combat(room, party, *_enemy_scales(run, room))
    combat["downed"] = run.flags.get("downed", [])
    run.flags = {**run.flags, "combat": combat}


def _resolve(run: QuestDungeonRun, party: list[Dweller], action: DungeonAction) -> Status:
    room = SiteRoom.model_validate(run.rooms[run.room_cursor])
    node = room.node
    flags = dict(run.flags)
    if action.fighter_id and not flags.get("combat"):
        raise ValidationException("Only a combat turn accepts a skill")
    if action.choice_id is not None and (flags.get("combat") or node.kind == "finale"):
        raise ValidationException("This room does not accept a choice")
    if combat := flags.get("combat"):
        state, won, lost, _ = resolve_turn(
            combat, party, use_skill=action.fighter_id is not None, fighter_id=action.fighter_id
        )
        run.flags = {**flags, "combat": state, "downed": state["downed"]}
        if lost:
            return Status.DEFEATED
        if not won:
            return Status.PLAYING
        flags = {**flags, "downed": state["downed"], "outcome": "Encounter won."}
        flags.pop("combat")
    elif node.kind == "trivia":
        question = node.trivia_questions[0]
        if action.choice_id not in {o.id for o in question.options}:
            raise ValidationException("Choose a listed answer")
        if action.choice_id != question.correct_option_id:
            _start_combat(run, room, party)
            return Status.PLAYING
        flags["outcome"] = "Correct answer."
    elif node.kind in {"choice", "trap"}:
        option = next((o for o in node.options if o.id == action.choice_id), None)
        if not option:
            raise ValidationException("Choose a listed approach")
        living = [d for d in party if str(d.id) not in flags.get("downed", [])]
        actor = _leader(living, option.stat)
        passed = roll_check(effective_stat(actor, option.stat), option.difficulty)
        branch = option.success if passed else option.failure
        damage = _trap_damage(run, branch)
        flags["outcome"] = f"{actor.first_name} succeeded." if passed else f"{actor.first_name} took {damage} damage."
        if damage >= actor.health:
            flags["downed"] = [*flags.get("downed", []), str(actor.id)]
        actor.health = max(1, actor.health - damage)
        if len(flags.get("downed", [])) == len(party):
            run.flags = flags
            return Status.DEFEATED
    elif node.kind == "finale":
        return Status.CLEARED
    else:
        raise ValidationException("Missing combat state")
    run.flags = flags
    run.room_cursor += 1
    return Status.PLAYING


async def play(db: AsyncSession, vault_id: UUID, quest_id: UUID, action: DungeonAction) -> QuestDungeonView:
    await crud.vault.lock_for_update(db, vault_id)
    link = ensure_found(
        await crud.quest_crud.get_link_for_update(db, vault_id=vault_id, quest_id=quest_id),
        VaultQuestCompletionLink,
        identifier=quest_id,
    )
    run = await crud.quest_crud.get_dungeon_run(db, link)
    if (
        not run
        or run.id != action.run_id
        or run.finished_at
        or run.room_cursor != action.expected_room
        or run.flags.get("turn", 0) != action.expected_turn
    ):
        raise ResourceConflictException("Quest attempt changed. Refresh before acting.")
    if action.action != "resolve" and (
        action.choice_id or (action.fighter_id and action.action in {"enter", "retreat"})
    ):
        raise ValidationException("Only room actions accept a choice or skill")
    party = await _party(db, run, lock=True)
    if action.action == "retreat" and run.status in {Status.WAITING, Status.PLAYING}:
        run.status = Status.RETREATED
    elif action.action == "enter" and run.status == Status.WAITING:
        run.status = Status.PLAYING
    elif action.action in {"stimpak", "radaway"} and run.status == Status.PLAYING:
        _treat(run, party, action)
    elif action.action == "resolve" and run.status == Status.PLAYING:
        run.status = _resolve(run, party, action)
    else:
        raise ValidationException("This action is unavailable during the current quest phase")
    run.flags = {**run.flags, "turn": action.expected_turn + 1}
    if run.status == Status.PLAYING:
        room = SiteRoom.model_validate(run.rooms[run.room_cursor])
        if room.node.kind == "combat" and not run.flags.get("combat"):
            _start_combat(run, room, party)
    else:
        quest = await crud.quest_crud.get(db, quest_id)
        if run.status == Status.CLEARED:
            await db.refresh(quest, ["quest_rewards"])
            run.pending_loot = [r.model_dump(mode="json") for r in quest.quest_rewards]
        else:
            run.pending_loot = []
        run.finished_at = utcnow()
        link.start_return(quest_return_leg_minutes(link.duration_minutes or quest.duration_minutes))
    result = _view(run, party)
    await db.commit()
    return result


def require_travelling(run: QuestDungeonRun | None) -> None:
    if run and run.status in {Status.WAITING, Status.PLAYING}:
        raise ValidationException("Enter the quest to continue")
