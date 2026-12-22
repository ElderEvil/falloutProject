"""Roster sources for the incident simulator: real vault snapshots and synthetic defenders.

Both paths use production's pure helpers (combat_power, damage_reductions). Synthetic profiles use local
stubs and validated catalog schemas — never bare Weapon/Outfit/Junk constructors (item-factory architecture
guard) — so no database writes.
"""

from dataclasses import dataclass
from enum import StrEnum
from typing import TYPE_CHECKING, cast
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import DamageChannel, HazardTeam
from app.services.combat.incident_sim import DefenderProfile
from app.services.hazard_team_service import TEAM_OUTFIT_NAMES
from app.utils.combat import combat_power
from app.utils.damage_reductions import damage_reductions
from app.utils.dwellers import _max_health_for_level

if TYPE_CHECKING:
    from app.models.dweller import Dweller
    from app.schemas.outfit import OutfitCreate

#: Synthetic defenders fight unarmed: the same stat weights the old whole-vault
#: power model used, so ``combat_power`` on a stub reproduces it exactly.
_SYNTHETIC_WEAPON_TYPE = "unarmed"


class _SyntheticWeaponType(StrEnum):
    UNARMED = _SYNTHETIC_WEAPON_TYPE


@dataclass(frozen=True)
class _SyntheticWeapon:
    """Minimal weapon stub exposing what ``combat_power`` reads."""

    damage_min: float
    damage_max: float
    weapon_type: _SyntheticWeaponType = _SyntheticWeaponType.UNARMED


def _catalog_outfit(name: str) -> "OutfitCreate":
    """Read the validated catalog outfit used by the production combat helpers."""
    from app.utils.static_data import game_data_store

    data = next((outfit for outfit in game_data_store.outfits if str(outfit.name).lower() == name.lower()), None)
    if data is None:
        raise ValueError(f"Outfit catalog has no {name!r} row")
    return data


class _SyntheticDweller:
    """Minimal dweller stand-in exposing what ``combat_power``/``damage_reductions`` read.

    No real ``Weapon``/``Outfit``/``Junk`` models are constructed; the stub only
    carries the attributes those pure helpers read: SPECIAL stats, level, weapon,
    an optional catalog outfit schema, and the ``visual_attributes`` that
    identity resolution treats as absent (human baseline, no faction perks).
    """

    def __init__(
        self,
        *,
        avg_special: float,
        avg_weapon_damage: float,
        avg_level: int,
        outfit: "OutfitCreate | None" = None,
    ) -> None:
        self.strength = avg_special
        self.perception = avg_special
        self.endurance = avg_special
        self.charisma = avg_special
        self.intelligence = avg_special
        self.agility = avg_special
        self.luck = avg_special
        self.level = avg_level
        self.weapon = _SyntheticWeapon(avg_weapon_damage, avg_weapon_damage)
        self.outfit = outfit
        self.visual_attributes = None


def synthetic_defenders(
    count: int,
    *,
    avg_special: float,
    avg_weapon_damage: float,
    avg_level: int,
    hazard_team: HazardTeam | None = None,
    team_size: int = 0,
    outfit_count: int | None = None,
) -> list[DefenderProfile]:
    """Build count synthetic defender profiles without constructing item models.

    First team_size hold an active hazard_team place; first outfit_count (default team_size) wear the team outfit
    — split to isolate place from gear. Production's pure helpers; health follows ``_max_health_for_level``,
    the same rule vault snapshots read through ``effective_max_health``.
    """
    max_health = _max_health_for_level(avg_level)
    wearing = team_size if outfit_count is None else outfit_count
    team_outfit_data = (
        _catalog_outfit(TEAM_OUTFIT_NAMES[hazard_team]) if hazard_team is not None and wearing > 0 else None
    )
    profiles: list[DefenderProfile] = []
    for index in range(count):
        on_team = hazard_team is not None and index < team_size
        stub = _SyntheticDweller(
            avg_special=avg_special,
            avg_weapon_damage=avg_weapon_damage,
            avg_level=avg_level,
            outfit=team_outfit_data if index < wearing else None,
        )
        profiles.append(
            DefenderProfile(
                label=f"synthetic-{index}",
                power=combat_power(cast("Dweller", stub)),
                max_health=max_health,
                reductions_physical=damage_reductions(stub, DamageChannel.PHYSICAL),
                reductions_fire=damage_reductions(stub, DamageChannel.FIRE),
                reductions_radiation=damage_reductions(stub, DamageChannel.RADIATION),
                teams=frozenset({hazard_team}) if on_team else frozenset(),
            )
        )
    return profiles


async def snapshot_vault_defenders(db_session: AsyncSession, vault_id: UUID) -> list[DefenderProfile]:
    """Load a vault's healthy adults as defender profiles (weapon/outfit/pet eager-loaded)."""
    from app.crud.dweller import dweller as crud_dweller
    from app.crud.team import team_crud
    from app.crud.vault import vault as vault_crud

    await vault_crud.get(db_session, vault_id)
    dwellers = await crud_dweller.get_healthy_adults_by_vault(db_session, vault_id)
    dweller_ids = [dweller.id for dweller in dwellers]
    active_teams: dict[UUID, set[HazardTeam]] = {dweller_id: set() for dweller_id in dweller_ids}
    for team in HazardTeam:
        for dweller_id in await team_crud.get_active_hazard_member_ids(db_session, vault_id, team, dweller_ids):
            active_teams[dweller_id].add(team)
    return [
        DefenderProfile(
            label=dweller.display_name,
            power=combat_power(dweller),
            max_health=dweller.effective_max_health,
            reductions_physical=damage_reductions(dweller, DamageChannel.PHYSICAL),
            reductions_fire=damage_reductions(dweller, DamageChannel.FIRE),
            reductions_radiation=damage_reductions(dweller, DamageChannel.RADIATION),
            teams=frozenset(active_teams[dweller.id]),
        )
        for dweller in dwellers
    ]
