"""Room rules shared by dungeon hosts. Only the calling service may commit staged effects."""

import random
from dataclasses import dataclass, field
from typing import Protocol
from uuid import UUID

from app.schemas.expedition import (
    EnemySpec,
    NodeBranch,
    NodeOption,
    NodeOutcome,
    SiteDefinition,
    SiteRoom,
    rarity_meets_floor,
)
from app.schemas.exploration_event import CombatOutcomeSchema, EnemySchema, LootItemSchema
from app.services import catalog_service as data_loader
from app.services.exploration.checks import roll_check
from app.services.exploration.loot_calculator import loot_calculator
from app.utils.exceptions import ValidationException


class DungeonContext(Protocol):
    """One locked journey. Hosts stage effects in the transaction that advances the room."""

    @property
    def party(self) -> tuple[UUID, ...]: ...
    @property
    def caps(self) -> int: ...
    def stat(self, name: str) -> int: ...
    def fight(self, enemy: EnemySchema) -> CombatOutcomeSchema: ...
    async def apply_damage(self, damage: int) -> bool:
        """Return whether the damage ended the journey in death."""
        ...

    async def apply_radiation(self, amount: int) -> None: ...
    def change_caps(self, delta: int) -> None: ...
    def credit_item(self, name: str, rarity: str, item_type: str) -> None: ...
    async def log_event(self, description: str, *, health_loss: int = 0) -> None: ...
    async def pause(self) -> None: ...
    def on_terminal(self) -> None: ...


class QuestDungeonAdapter(DungeonContext, Protocol):
    """Quest-side contract only. The quest run will hold rewards until the party returns."""

    vault_id: UUID
    quest_id: UUID
    run_id: UUID


CACHE_CAPS = {"small": (5, 15), "standard": (10, 30), "rich": (20, 50)}


@dataclass
class BranchResult:
    """Accumulated effects of one applied branch."""

    texts: list[str] = field(default_factory=list)
    check_passed: bool | None = None
    damage_taken: int = 0
    caps_gained: int = 0
    loot_gained: list[str] = field(default_factory=list)
    dweller_died: bool = False
    defeated: bool = False
    # Serialized EnemySpec dicts of the full pack fought; persisted into run.flags for retry + XP credit.
    fought_enemies: list[dict] = field(default_factory=list)
    # Per-enemy outcomes in fight order; surfaced to the client as the battle feed.
    combat: list[dict] = field(default_factory=list)

    def to_outcome(self) -> NodeOutcome:
        return NodeOutcome(
            check_passed=self.check_passed,
            text=" ".join(self.texts),
            damage_taken=self.damage_taken,
            caps_gained=self.caps_gained,
            loot_gained=self.loot_gained,
            combat=self.combat,
        )


def roll_gear(luck: int, item_type: str, floor: str | None, attempts: int = 3) -> LootItemSchema:
    """Roll an item with a guaranteed rarity floor (bounded rerolls, eligible-pool fallback)."""
    if floor is None:
        return loot_calculator.roll_item(luck, item_type)
    for _ in range(max(1, attempts)):
        candidate = loot_calculator.roll_item(luck, item_type)
        if rarity_meets_floor(candidate.rarity, floor):
            return candidate
    return loot_calculator.roll_item(luck, item_type, min_rarity=floor)


async def _apply_branch(
    ctx: DungeonContext,
    luck: int,
    branch: NodeBranch,
    result: BranchResult,
) -> None:
    """Apply one terminal branch: cache, combat, trap, trade, or nothing."""
    if branch.cache_tier is not None:
        caps_min, caps_max = CACHE_CAPS[branch.cache_tier]
        caps = random.randint(caps_min, caps_max)
        ctx.change_caps(caps)
        result.caps_gained += caps
        result.texts.append(f"Cache searched: +{caps} caps.")
        item_type = branch.cache_item or ("junk" if branch.cache_tier != "small" else None)
        if item_type is not None:
            item = roll_gear(luck, item_type, branch.cache_floor)
            ctx.credit_item(item.name, item.rarity, item_type)
            result.loot_gained.append(f"{item.name} ({item.rarity})")
            result.texts.append(f"Found {item.name} ({item.rarity}).")
    if branch.combat_enemies:
        await fight_pack(ctx, branch.combat_enemies, result)
        if result.defeated or result.dweller_died:
            return
    if branch.trap_damage_min is not None:
        damage = random.randint(branch.trap_damage_min, branch.trap_damage_max or branch.trap_damage_min)
        await _take_damage(ctx, damage, result)
    if branch.trade_cost_caps:
        ctx.change_caps(-branch.trade_cost_caps)
        result.texts.append(f"Traded {branch.trade_cost_caps} caps.")


async def _take_damage(ctx: DungeonContext, damage: int, result: BranchResult) -> None:
    died = await ctx.apply_damage(damage)
    result.damage_taken += damage
    if died:
        result.dweller_died = True
        result.texts.append(f"Took {damage} damage. The dweller died in the wasteland.")
    else:
        result.texts.append(f"Took {damage} damage.")


async def _fight_enemy(ctx: DungeonContext, enemy: EnemySchema, result: BranchResult) -> CombatOutcomeSchema:
    outcome = ctx.fight(enemy)
    if outcome.victory:
        result.texts.append(f"Defeated {enemy.name}!")
    else:
        result.texts.append(f"Overpowered by {enemy.name}!")
    result.combat.append({"enemy": enemy.name, "victory": outcome.victory, "damage_taken": outcome.health_loss})
    await _take_damage(ctx, outcome.health_loss, result)
    return outcome


async def fight_pack(ctx: DungeonContext, enemies: list[EnemySpec], result: BranchResult) -> None:
    """Fight a pack in order, stopping at defeat or death and retaining it for retries."""
    result.fought_enemies = [spec.model_dump() for spec in enemies]
    for spec in enemies:
        outcome = await _fight_enemy(ctx, data_loader.resolve_enemy_spec(spec), result)
        if not outcome.victory:
            result.defeated = True
            return
        if result.dweller_died:
            return


def _find_option(node_options: list[NodeOption], choice_id: str | None) -> NodeOption:
    if choice_id is None:
        raise ValidationException("This room needs a choice: pass choice_id")
    for option in node_options:
        if option.id == choice_id:
            return option
    raise ValidationException(f"Unknown choice {choice_id!r} for this room")


async def _resolve_choice_branch(
    ctx: DungeonContext,
    option: NodeOption,
    result: BranchResult,
) -> None:
    option_stat = ctx.stat(option.stat)
    result.check_passed = roll_check(option_stat, option.difficulty)
    if result.check_passed:
        result.texts.append(f"{option.label}: success!")
        await _apply_branch(ctx, ctx.stat("luck"), option.success, result)
    else:
        result.texts.append(f"{option.label}: failed.")
        if option.failure.trade_cost_caps and ctx.caps < option.failure.trade_cost_caps:
            result.texts.append("No caps to salvage it with.")
            return
        await _apply_branch(ctx, ctx.stat("luck"), option.failure, result)


async def resolve_room(
    ctx: DungeonContext,
    site: SiteDefinition,
    room: SiteRoom,
    choice_id: str | None,
    result: BranchResult,
) -> bool:
    """Resolve one room node. Returns True when the finale vault was paid."""
    node = room.node
    luck = ctx.stat("luck")

    if node.kind == "combat":
        await fight_pack(ctx, node.enemies, result)
        if result.defeated or result.dweller_died:
            return False
    elif node.kind == "choice":
        option = _find_option(node.options, choice_id)
        if option.success.trade_cost_caps and ctx.caps < option.success.trade_cost_caps:
            result.texts.append(f"{option.label}: success, but short on caps — the deal falls back.")
            await _apply_branch(ctx, luck, option.failure, result)
        else:
            await _resolve_choice_branch(ctx, option, result)
    elif node.kind == "trap":
        if node.options:
            option = _find_option(node.options, choice_id)
            await _resolve_choice_branch(ctx, option, result)
        else:
            damage = random.randint(node.damage_min or 0, node.damage_max or 0)
            await _take_damage(ctx, damage, result)
        if node.radiation:
            await ctx.apply_radiation(node.radiation)
    elif node.kind == "finale":
        full_vault = True
        if node.stat is not None and node.difficulty is not None:
            full_vault = result.check_passed = roll_check(ctx.stat(node.stat), node.difficulty)
            result.texts.append("Terminal cracked: full vault!" if full_vault else "Terminal resisted: half vault.")
        pay_reward_vault(ctx, site, full=full_vault, result=result)
        return True
    else:
        raise ValidationException(f"Unknown node kind {node.kind!r} in site {site.id}")
    return False


def pay_reward_vault(
    ctx: DungeonContext,
    site: SiteDefinition,
    *,
    full: bool,
    result: BranchResult,
) -> None:
    vault = site.reward_vault
    caps_min, caps_max = (vault.caps_min, vault.caps_max) if full else (vault.caps_min // 2, vault.caps_max // 2)
    caps = random.randint(caps_min, caps_max)
    ctx.change_caps(caps)
    result.caps_gained += caps
    result.texts.append(f"Reward vault: +{caps} caps.")
    if vault.item is not None:
        attempts = vault.item.attempts if full else 1
        item = roll_gear(ctx.stat("luck"), vault.item.type, vault.item.floor, attempts)
        ctx.credit_item(item.name, item.rarity, vault.item.type)
        result.loot_gained.append(f"{item.name} ({item.rarity})")
        result.texts.append(f"Claimed {item.name} ({item.rarity}).")
    for _ in range(vault.junk_bundles):
        junk = loot_calculator.select_random_junk(ctx.stat("luck"))
        ctx.credit_item(junk.name, junk.rarity, "junk")
        result.loot_gained.append(f"{junk.name} ({junk.rarity})")
    for _ in range(vault.stimpaks):
        ctx.credit_item("Stimpak", "Common", "stimpak")
        result.loot_gained.append("Stimpak")
