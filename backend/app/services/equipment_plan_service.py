"""Allocate a vault's spare weapons and outfits to the dwellers who lack them.

The storage view answers one question: with this much spare gear and this many dwellers
missing it, who should get what? Ranking items individually cannot answer it, because a
gain is measured against what a dweller already holds — every spare weapon scores best
against the same unarmed dweller, so the list becomes twenty rows about one person.

So the plan allocates instead: it walks the recipients once, best (highest level) first,
and hands each the best item still in storage. A handed item is consumed, so a plan of
twenty rows is twenty different dwellers. Weapons and outfits are allocated
independently and never compared: damage and SPECIAL are not one unit.

Weapons are measured in average damage over the weapon the dweller already holds.
Outfits are measured in the stat the recipient's room works at — a power-room worker's
+2 Strength is worth more than a suit with a bigger total spread — and fall back to the
outfit's total SPECIAL bonus for a dweller with no room ability.

Only strictly positive gains count, so a spare that would be a sideways or downgrade
swap stays in storage. Eligible recipients are alive, mature, in the vault and not away:
the same gate the equip endpoint applies (``is_mature`` plus ``AWAY_STATUSES``), not a
second maturity rule.
"""

from collections.abc import Callable
from dataclasses import dataclass
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import AWAY_STATUSES, SPECIAL_STATS
from app.crud.dweller import dweller as dweller_crud
from app.crud.item_base import get_items_by_vault
from app.models.dweller import Dweller
from app.models.outfit import Outfit
from app.models.weapon import Weapon
from app.utils.combat import weapon_average_damage

#: A candidate's ranking for one recipient, highest first component wins. Components
#: beyond the first only separate otherwise-equal candidates.
Ranking = tuple[float, ...]


@dataclass(frozen=True)
class GearPlanRow:
    """One spare item and the dweller the plan gives it to."""

    item_id: UUID
    item_name: str
    dweller_id: UUID
    dweller_name: str
    dweller_level: int
    gain_label: str
    gain_value: float
    room_name: str | None = None
    room_tier: int | None = None


@dataclass(frozen=True)
class GearCapacity:
    """Vault-wide supply and demand behind the plan; counts cover the whole vault."""

    weapons_spare: int
    weapons_unarmed: int
    outfits_spare: int
    outfits_without: int


@dataclass(frozen=True)
class GearPlan:
    """A vault's capacity counts plus the capped allocation rows per kind."""

    capacity: GearCapacity
    weapons: list[GearPlanRow]
    outfits: list[GearPlanRow]


def _format_number(value: float) -> str:
    """Round to one decimal and drop a trailing ``.0`` so labels read ``+18``, not ``+18.0``."""
    return f"{round(value, 1):g}"


def _outfit_bonus(outfit: Outfit | None, stat: str) -> int:
    """A single SPECIAL bonus from an outfit; a missing outfit or field counts as zero."""
    return (getattr(outfit, stat, 0) or 0) if outfit is not None else 0


def _total_special_bonus(outfit: Outfit | None) -> int:
    """Sum of every SPECIAL bonus an outfit grants."""
    return sum(_outfit_bonus(outfit, stat) for stat in SPECIAL_STATS)


def _room_ability(dweller: Dweller) -> str | None:
    """The stat the dweller's room works at, or None when they have no room."""
    return dweller.room.ability.value if dweller.room is not None and dweller.room.ability is not None else None


def _weapon_rank(_dweller: Dweller, candidate: Weapon) -> Ranking:
    """A weapon ranks on average damage alone; the recipient does not change which hit hardest."""
    return (weapon_average_damage(candidate),)


def _weapon_gain(dweller: Dweller, candidate: Weapon) -> tuple[float, str]:
    """Average damage the candidate adds over what the dweller already holds (zero when unarmed)."""
    equipped_damage = weapon_average_damage(dweller.weapon) if dweller.weapon is not None else 0.0
    return weapon_average_damage(candidate) - equipped_damage, "damage"


def _outfit_rank(dweller: Dweller, candidate: Outfit) -> Ranking | None:
    """Rank an outfit for one recipient: room ability first, total SPECIAL as the tie-break.

    Returns None for an outfit the recipient cannot wear, which skips that item for this
    dweller only — the next eligible item still reaches them.
    """
    if candidate.gender is not None and candidate.gender != dweller.gender:
        return None
    ability = _room_ability(dweller)
    if ability is None:
        return (_total_special_bonus(candidate),)
    return (_outfit_bonus(candidate, ability), _total_special_bonus(candidate))


def _outfit_gain(dweller: Dweller, candidate: Outfit) -> tuple[float, str]:
    """Bonus delta in the stat the recipient's room works at, or total SPECIAL without a room.

    Returns the gain and the label naming the stat it was measured in.
    """
    ability = _room_ability(dweller)
    if ability is None:
        return float(_total_special_bonus(candidate) - _total_special_bonus(dweller.outfit)), "SPECIAL"
    return float(_outfit_bonus(candidate, ability) - _outfit_bonus(dweller.outfit, ability)), ability[:3].upper()


def _eligible_recipients(dwellers: list[Dweller]) -> list[Dweller]:
    """Alive, mature, in-vault dwellers, keeping the level order the CRUD read established."""
    return [dweller for dweller in dwellers if dweller.is_mature and dweller.status not in AWAY_STATUSES]


def _best_remaining[ItemT: (Weapon, Outfit)](
    dweller: Dweller,
    items: list[ItemT],
    rank: Callable[[Dweller, ItemT], Ranking | None],
) -> ItemT | None:
    """Highest-ranked item left in storage that this dweller may take; ties by name, then id."""
    best_rank: Ranking | None = None
    best: list[ItemT] = []
    for item in items:
        ranking = rank(dweller, item)
        if ranking is None:
            continue
        if best_rank is None or ranking > best_rank:
            best_rank, best = ranking, [item]
        elif ranking == best_rank:
            best.append(item)
    if best_rank is None:
        return None
    return min(best, key=lambda item: (item.name, str(item.id)))


def _allocate[ItemT: (Weapon, Outfit)](
    recipients: list[Dweller],
    items: list[ItemT],
    *,
    rank: Callable[[Dweller, ItemT], Ranking | None],
    gain: Callable[[Dweller, ItemT], tuple[float, str]],
    limit: int,
    names_room: bool = False,
) -> list[GearPlanRow]:
    """Hand each recipient, in the order given, the best item still unclaimed.

    ``rank`` orders the remaining items for one recipient and ``gain`` returns the delta
    plus the unit it is measured in. A recipient whose best remaining item is not an
    improvement is skipped without consuming it, so the item stays available to a dweller
    it does help. Consumed items are dropped from ``items``, which is what keeps every
    row a different dweller.
    """
    remaining = list(items)
    rows: list[GearPlanRow] = []
    for dweller in recipients:
        if len(rows) >= limit or not remaining:
            break
        item = _best_remaining(dweller, remaining, rank)
        if item is None:
            continue
        gain_value, unit = gain(dweller, item)
        if gain_value <= 0:
            continue
        remaining = [candidate for candidate in remaining if candidate is not item]
        room = dweller.room if names_room else None
        rows.append(
            GearPlanRow(
                item_id=item.id,
                item_name=item.name,
                dweller_id=dweller.id,
                dweller_name=dweller.display_name,
                dweller_level=dweller.level,
                gain_label=f"+{_format_number(gain_value)} {unit}",
                gain_value=gain_value,
                room_name=room.name if room is not None else None,
                room_tier=room.tier if room is not None else None,
            )
        )
    return rows


async def build_gear_plan(db_session: AsyncSession, vault_id: UUID, *, limit: int = 20) -> GearPlan:
    """Allocate a vault's spare weapons and outfits to the dwellers who lack them.

    Returns the vault-wide capacity counts and, per kind, at most ``limit`` rows in
    allocation order (level descending). The capacity counts read the whole vault, so
    they never shrink to the truncated lists.
    """
    recipients = _eligible_recipients(list(await dweller_crud.get_equipment_recipients(db_session, vault_id)))
    weapons: list[Weapon] = list(
        await get_items_by_vault(db_session, Weapon, vault_id, limit=None, unassigned_only=True)
    )
    outfits: list[Outfit] = list(
        await get_items_by_vault(db_session, Outfit, vault_id, limit=None, unassigned_only=True)
    )

    return GearPlan(
        capacity=GearCapacity(
            weapons_spare=len(weapons),
            weapons_unarmed=sum(1 for dweller in recipients if dweller.weapon is None),
            outfits_spare=len(outfits),
            outfits_without=sum(1 for dweller in recipients if dweller.outfit is None),
        ),
        weapons=_allocate(recipients, weapons, rank=_weapon_rank, gain=_weapon_gain, limit=limit),
        outfits=_allocate(recipients, outfits, rank=_outfit_rank, gain=_outfit_gain, limit=limit, names_room=True),
    )
