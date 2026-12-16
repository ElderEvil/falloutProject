"""Deterministic danger bands for map clearance (no RNG)."""

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any, Protocol

from app.core.enums import EncounterBand, RequirementType
from app.core.game_config import game_config

BASELINE_SPECIAL = 5


@dataclass(frozen=True)
class EncounterProfile:
    danger: int
    min_party: int
    ref_level: int
    required_power: float
    complete_power: float

    def band(self, party_power: float) -> EncounterBand:
        if party_power >= self.complete_power:
            return EncounterBand.CLEAN
        if party_power >= self.required_power:
            return EncounterBand.COSTLY
        return EncounterBand.REPELLED


def reference_power(level: int) -> float:
    """Power of one base-SPECIAL, unarmed dweller at ``level``."""
    weights = game_config.combat.weapon_stat_weights.get("unarmed") or {}
    stat_power = sum(BASELINE_SPECIAL * weight for weight in weights.values())
    # The reference dweller is unarmed, so its fists are damage like any weapon's.
    fists = BASELINE_SPECIAL * game_config.combat.unarmed_damage_per_strength
    return stat_power + fists + level * game_config.combat.level_bonus_multiplier


def profile_for(difficulty: int) -> EncounterProfile:
    dispatch = game_config.exploration.dispatch
    danger = min(5, max(1, difficulty))
    row = dispatch.danger_profiles[danger]
    budget = row.min_party * reference_power(row.ref_level)
    return EncounterProfile(
        danger=danger,
        min_party=row.min_party,
        ref_level=row.ref_level,
        required_power=budget,
        complete_power=budget * dispatch.complete_mult,
    )


def band_damage(max_health: int, band: EncounterBand) -> int:
    """Damage one member takes for a band, as a rounded share of its own max HP."""
    pct = game_config.exploration.dispatch.band_damage_pct[band.value]
    return max(1, round(max_health * pct)) if pct > 0 else 0


def quest_profile(ref_level: int, min_party: int) -> EncounterProfile:
    """Profile for a quest that states its own party size and level."""
    budget = min_party * reference_power(ref_level)
    return EncounterProfile(
        danger=0,
        min_party=min_party,
        ref_level=ref_level,
        required_power=budget,
        complete_power=budget * game_config.exploration.dispatch.complete_mult,
    )


class _Requirement(Protocol):
    requirement_type: Any
    requirement_data: dict[str, Any]
    is_mandatory: bool


def quest_encounter_profile(
    category: str | None,
    chain_id: str | None,
    chain_order: int | None,
    requirements: Iterable[_Requirement],
    danger: int | None = None,
) -> EncounterProfile | None:
    """The profile a combat quest resolves against: the hardest of its mandatory level gates and catalog danger.

    None for non-combat quests, the training opener and quests with neither; those never fail on strength.
    """
    if category != "combat" or (chain_id == "vault_tec_training" and chain_order == 1):
        return None
    profiles = [
        quest_profile(int(req.requirement_data.get("level", 1)), int(req.requirement_data.get("count", 1)))
        for req in requirements
        if req.requirement_type == RequirementType.LEVEL and req.is_mandatory
    ]
    if danger is not None:
        row = game_config.exploration.dispatch.quest_danger_profiles[danger]
        profiles.append(quest_profile(row.ref_level, row.min_party))
    return max(profiles, key=lambda profile: profile.required_power, default=None)


PARTY_COUNT_GATES = (RequirementType.LEVEL, RequirementType.ATTACK, RequirementType.STAT)


def mandatory_party_floor(requirements: Iterable[_Requirement]) -> int:
    """Smallest party quest start can accept: the largest count any mandatory per-dweller gate asks for."""
    return max(
        (
            int(req.requirement_data.get("count", 1))
            for req in requirements
            if req.requirement_type in PARTY_COUNT_GATES and req.is_mandatory
        ),
        default=1,
    )
