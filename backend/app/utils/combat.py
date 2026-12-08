"""Combat power calculation shared by incident and arena combat."""

from dataclasses import dataclass
from typing import Protocol

from app.core.game_config import game_config
from app.models.dweller import Dweller
from app.options.identity_modifiers import effective_stat, weapon_damage_pct

UNARMED = "unarmed"


class WeaponDamage(Protocol):
    damage_min: int
    damage_max: int


def weapon_average_damage(weapon: WeaponDamage) -> float:
    """Mean of a weapon's damage roll."""
    return (weapon.damage_min + weapon.damage_max) / 2


def attack_power(dweller: Dweller, *, apply_bonus: bool = True) -> float:
    """Damage this dweller deals per attack, scaled by weapon-type bonuses unless *apply_bonus* is False.

    Unarmed is not zero: fists hit for ``strength * unarmed_damage_per_strength`` and take the
    melee bonus, so a super mutant's body is worth something even with no weapon equipped.
    """
    weapon = dweller.weapon
    if weapon is None:
        damage = effective_stat(dweller, "strength") * game_config.combat.unarmed_damage_per_strength
        if not apply_bonus:
            return damage
        return damage * (1 + weapon_damage_pct(dweller, "melee"))
    damage = weapon_average_damage(weapon)
    if not apply_bonus:
        return damage
    return damage * (1 + weapon_damage_pct(dweller, weapon.weapon_type.value))


@dataclass(frozen=True)
class ExpeditionCombatProfile:
    """Live combat inputs for an exploring dweller."""

    strength: int
    agility: int
    endurance: int
    weapon_damage: float


def expedition_combat_profile(dweller: Dweller) -> ExpeditionCombatProfile:
    """Live combat inputs: effective SPECIAL (identity + equipped outfit) + equipped weapon average damage."""
    return ExpeditionCombatProfile(
        strength=effective_stat(dweller, "strength"),
        agility=effective_stat(dweller, "agility"),
        endurance=effective_stat(dweller, "endurance"),
        weapon_damage=attack_power(dweller, apply_bonus=False),
    )


def combat_power(dweller: Dweller) -> float:
    """Total combat power of a single dweller: weapon-type-weighted SPECIAL + weapon damage + level bonus."""
    weapon_type = dweller.weapon.weapon_type.value if dweller.weapon else UNARMED
    weights = game_config.combat.weapon_stat_weights.get(weapon_type) or game_config.combat.weapon_stat_weights[UNARMED]
    stat_power = sum(effective_stat(dweller, stat) * weight for stat, weight in weights.items())
    level_bonus = dweller.level * game_config.combat.level_bonus_multiplier
    return stat_power + attack_power(dweller) + level_bonus


def total_combat_power(dwellers: list[Dweller]) -> float:
    """Total combat power across multiple dwellers (incident defender strength)."""
    return sum(combat_power(dweller) for dweller in dwellers)
