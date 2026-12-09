"""Rank unassigned weapons and outfits by the dweller who gains the most from them.

The storage view needs a plain answer to "is any of this worth equipping?": for each
item sitting in storage, the single dweller it would help most and by how much.

Weapons are measured in average damage over the weapon the dweller already holds.
Outfits are measured in the stat the recipient's room works at — a power-room
worker's +2 Strength is worth more than a suit with a bigger total spread. A
dweller with no room ability falls back to the outfit's total SPECIAL bonus.

Only strictly positive gains count, so "sideways" gear is not suggested. Eligible
recipients are alive, mature, in the vault and not away: the same gate the equip
endpoint applies (``is_mature`` plus ``AWAY_STATUSES``), not a second maturity rule.
"""

from dataclasses import dataclass
from typing import Literal
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import AWAY_STATUSES, SPECIAL_STATS
from app.crud.dweller import dweller as dweller_crud
from app.crud.item_base import get_items_by_vault
from app.models.dweller import Dweller
from app.models.outfit import Outfit
from app.models.weapon import Weapon
from app.utils.combat import weapon_average_damage

SuggestionKind = Literal["weapon", "outfit"]


@dataclass(frozen=True)
class GearSuggestion:
    """One unassigned item and the dweller who would gain the most from it."""

    item_id: UUID
    kind: SuggestionKind
    item_name: str
    dweller_id: UUID
    dweller_name: str
    gain_label: str
    gain_value: float


def _format_number(value: float) -> str:
    """Round to one decimal and drop a trailing ``.0`` so labels read ``+18``, not ``+18.0``."""
    return f"{round(value, 1):g}"


def _outfit_bonus(outfit: Outfit | None, stat: str) -> int:
    """A single SPECIAL bonus from an outfit; a missing outfit or field counts as zero."""
    return (getattr(outfit, stat, 0) or 0) if outfit is not None else 0


def _total_special_bonus(outfit: Outfit | None) -> int:
    """Sum of every SPECIAL bonus an outfit grants."""
    return sum(_outfit_bonus(outfit, stat) for stat in SPECIAL_STATS)


def _weapon_gain(dweller: Dweller, candidate: Weapon) -> float:
    """Average damage the candidate adds over what the dweller already holds (zero when unarmed)."""
    equipped_damage = weapon_average_damage(dweller.weapon) if dweller.weapon is not None else 0.0
    return weapon_average_damage(candidate) - equipped_damage


def _outfit_gain(dweller: Dweller, candidate: Outfit) -> tuple[float, str]:
    """Bonus delta in the stat the recipient's room works at, or total SPECIAL without a room.

    Returns the gain and the label naming the stat it was measured in.
    """
    ability = dweller.room.ability if dweller.room is not None else None
    if ability is None:
        gain = _total_special_bonus(candidate) - _total_special_bonus(dweller.outfit)
        return float(gain), "SPECIAL"
    stat = ability.value
    gain = _outfit_bonus(candidate, stat) - _outfit_bonus(dweller.outfit, stat)
    return float(gain), stat[:3].upper()


def _eligible_recipients(dwellers: list[Dweller]) -> list[Dweller]:
    """Alive, mature, in-vault dwellers, ordered by name then id for deterministic ties."""
    eligible = [dweller for dweller in dwellers if dweller.is_mature and dweller.status not in AWAY_STATUSES]
    return sorted(eligible, key=lambda dweller: (dweller.display_name, str(dweller.id)))


def _best_positive_gain(entries: list[tuple[Dweller, float, str]]) -> tuple[Dweller, float, str] | None:
    """Recipient with the largest strictly positive gain; the first in name order wins a tie."""
    best: tuple[Dweller, float, str] | None = None
    for dweller, gain, stat_label in entries:
        if gain > 0 and (best is None or gain > best[1]):
            best = (dweller, gain, stat_label)
    return best


def _suggestion(item: Weapon | Outfit, kind: SuggestionKind, best: tuple[Dweller, float, str]) -> GearSuggestion:
    """Build the outward suggestion row for one item's winning recipient."""
    dweller, gain, stat_label = best
    return GearSuggestion(
        item_id=item.id,
        kind=kind,
        item_name=item.name,
        dweller_id=dweller.id,
        dweller_name=dweller.display_name,
        gain_label=f"+{_format_number(gain)} {stat_label}",
        gain_value=gain,
    )


async def suggest_gear(
    db_session: AsyncSession, vault_id: UUID, *, limit: int = 20
) -> tuple[int, list[GearSuggestion]]:
    """Rank a vault's unassigned weapons and outfits by their best recipient.

    Returns ``(total_count, suggestions)``: the number of unassigned items that would
    improve someone (before truncation) and the sorted, capped suggestion list.
    """
    dwellers = _eligible_recipients(list(await dweller_crud.get_equipment_recipients(db_session, vault_id)))
    if not dwellers:
        return 0, []

    weapons: list[Weapon] = list(
        await get_items_by_vault(db_session, Weapon, vault_id, limit=None, unassigned_only=True)
    )
    outfits: list[Outfit] = list(
        await get_items_by_vault(db_session, Outfit, vault_id, limit=None, unassigned_only=True)
    )

    suggestions: list[GearSuggestion] = []
    for weapon in weapons:
        best = _best_positive_gain([(dweller, _weapon_gain(dweller, weapon), "damage") for dweller in dwellers])
        if best is not None:
            suggestions.append(_suggestion(weapon, "weapon", best))

    for outfit in outfits:
        entries = [
            (dweller, *_outfit_gain(dweller, outfit))
            for dweller in dwellers
            if outfit.gender is None or outfit.gender == dweller.gender
        ]
        best = _best_positive_gain(entries)
        if best is not None:
            suggestions.append(_suggestion(outfit, "outfit", best))

    suggestions.sort(key=lambda suggestion: (-suggestion.gain_value, suggestion.item_name, str(suggestion.item_id)))
    return len(suggestions), suggestions[:limit]
