"""Resolve a dweller's race and faction into one set of mechanical modifiers.

The single reader for identity mechanics: combat, production, radiation and incident
resolution all ask this module instead of branching on race or faction themselves.
Pure and session-free, so game-loop actors and API paths share the same rules.
"""

from dataclasses import dataclass

from app.core.enums import SPECIAL_STATS
from app.core.game_config import game_config
from app.options.factions import FactionPerks, perks_for_faction
from app.options.pet_modifiers import MAX_DAMAGE_PCT_BONUS, pet_modifiers_for
from app.options.races import (
    RaceModifiers,
    melee_damage_pct_for,
    modifiers_for_race,
    state_stat_deltas_for,
)
from app.utils.collectibles import magazine_boon_bonus
from app.utils.equipped import equipped_outfit

#: Weapon types whose faction perk is a damage bonus, keyed by the weapon-type value.
_WEAPON_PERK_FIELDS: dict[str, str] = {
    "energy": "energy_weapon_damage_pct",
    "melee": "melee_damage_pct",
}


@dataclass(frozen=True)
class IdentityModifiers:
    """Combined racial and faction effects for one dweller."""

    strength: int = 0
    perception: int = 0
    endurance: int = 0
    charisma: int = 0
    intelligence: int = 0
    agility: int = 0
    luck: int = 0
    radiation_immune: bool = False
    radiation_resist_pct: float = 0.0
    energy_weapon_damage_pct: float = 0.0
    melee_damage_pct: float = 0.0
    incident_response_pct: float = 0.0
    production_pct: float = 0.0


def _combine(
    race: RaceModifiers,
    faction: FactionPerks,
    state_deltas: dict[str, int] | None = None,
    race_melee_pct: float = 0.0,
) -> IdentityModifiers:
    deltas = state_deltas or {}
    return IdentityModifiers(
        strength=race.strength + deltas.get("strength", 0),
        perception=race.perception + deltas.get("perception", 0),
        endurance=race.endurance + deltas.get("endurance", 0),
        charisma=race.charisma + deltas.get("charisma", 0),
        intelligence=race.intelligence + deltas.get("intelligence", 0),
        agility=race.agility + deltas.get("agility", 0),
        luck=race.luck + deltas.get("luck", 0),
        radiation_immune=race.radiation_immune,
        radiation_resist_pct=min(1.0, race.radiation_resist_pct + faction.radiation_resist_pct),
        energy_weapon_damage_pct=faction.energy_weapon_damage_pct,
        melee_damage_pct=faction.melee_damage_pct + race_melee_pct,
        incident_response_pct=faction.incident_response_pct,
        production_pct=faction.production_pct,
    )


def identity_modifiers_for(entity: object) -> IdentityModifiers:
    """Combined race and faction modifiers for an entity, defaulting to a neutral identity.

    Race and faction are gated separately: ``features.race_mechanics`` covers stat
    deltas and racial resistances, ``features.faction_mechanics`` covers perks.
    Non-human radiation immunity survives either switch, so RadAway is never
    required for races that cannot use it.
    """
    race = modifiers_for_race(entity)
    state_deltas = state_stat_deltas_for(entity)
    # Body melee bonus (a behemoth's fists) is a race rule, so it follows the race switch.
    race_melee_pct = melee_damage_pct_for(entity)
    if not game_config.features.race_mechanics:
        race = RaceModifiers(radiation_immune=race.radiation_immune)
        state_deltas = {}
        race_melee_pct = 0.0

    faction = perks_for_faction(entity) if game_config.features.faction_mechanics else FactionPerks()
    return _combine(race, faction, state_deltas, race_melee_pct)


def effective_stat(entity: object, stat: str) -> int:
    """A dweller's stat after identity, outfit, pet, collectible and magazine modifiers, floored at 1.

    Derived on read and never persisted: the stored SPECIAL stays the trained value,
    so removing a race, faction, outfit, or pet cannot leave a permanent stat change behind.
    The outfit and pet are read via ``__dict__`` (no lazy IO, a missing relationship means no
    bonus), and both the collectible bonus and the magazine boon are plain columns with no clock
    — a magazine is a one-time find, so its point lasts as long as the dweller.
    The result is not capped — a 10 S dweller in a +5 S outfit with a +2 S pet, one Strength
    bobblehead and a Guns and Bullets counts as 19.
    """
    if stat not in SPECIAL_STATS:
        raise ValueError(f"Unknown SPECIAL stat: {stat!r}")
    outfit = equipped_outfit(entity)
    outfit_bonus = getattr(outfit, stat, 0) if outfit is not None else 0
    pet_bonus = getattr(pet_modifiers_for(entity), stat)
    collectible_bonus = (getattr(entity, "collectible_bonus", None) or {}).get(stat, 0)
    magazine_bonus = magazine_boon_bonus(getattr(entity, "magazine_boon", None), stat)
    return max(
        1,
        getattr(entity, stat)
        + getattr(identity_modifiers_for(entity), stat)
        + outfit_bonus
        + pet_bonus
        + collectible_bonus
        + magazine_bonus,
    )


def weapon_damage_pct(entity: object, weapon_type: str) -> float:
    """Damage bonus for a weapon type: capped faction-and-pet perks plus the body's own bonus.

    The total multiplier ``1 + faction + pet`` is capped at ``MAX_DAMAGE_PCT_BONUS``, because that
    cap guards against perk stacking. A race/state body bonus is anatomy rather than a perk, so it
    sits outside the cap: a behemoth's fists keep their size on top of a tribe's melee perk.
    """
    field = _WEAPON_PERK_FIELDS.get(weapon_type)
    if field is None:
        return 0.0
    combined = getattr(identity_modifiers_for(entity), field)
    perks = perks_for_faction(entity) if game_config.features.faction_mechanics else FactionPerks()
    body_bonus = combined - getattr(perks, field)
    pet_bonus = pet_modifiers_for(entity).damage_pct
    return min(MAX_DAMAGE_PCT_BONUS - 1.0, getattr(perks, field) + pet_bonus) + body_bonus
