"""Pure combat math for incidents: power, damage, suppression, and loot rolls."""

import random
from dataclasses import dataclass

from app.core.enums import IncidentType
from app.core.game_config import game_config
from app.models.dweller import Dweller
from app.utils.combat import total_combat_power
from app.utils.static_data import game_data_store


@dataclass(frozen=True)
class IncidentRewardTier:
    """What an incident type pays out, before difficulty scaling."""

    caps_multiplier: float
    item_kind: str | None = None
    item_rarity: str | None = None
    elite_rarity: str | None = None
    elite_difficulty: int = 7


ARMED_RAID_TIER = IncidentRewardTier(
    caps_multiplier=1.0,
    item_kind="weapon",
    item_rarity="common",
    elite_rarity="rare",
    elite_difficulty=7,
)

# Hazards pay in experience; infestations in caps; intrusions in caps and gear,
# escalating to the vault's best salvage.
INCIDENT_REWARD_TIERS: dict[IncidentType, IncidentRewardTier] = {
    IncidentType.FIRE: IncidentRewardTier(caps_multiplier=0.0),
    IncidentType.RADROACH_INFESTATION: IncidentRewardTier(caps_multiplier=0.25),
    IncidentType.MOLE_RAT_ATTACK: IncidentRewardTier(caps_multiplier=0.5),
    IncidentType.RADSCORPION_ATTACK: IncidentRewardTier(caps_multiplier=0.5),
    IncidentType.FERAL_GHOUL_ATTACK: IncidentRewardTier(caps_multiplier=0.6, item_kind="junk", item_rarity="common"),
    IncidentType.RAIDER_ATTACK: ARMED_RAID_TIER,
    IncidentType.SYNTH_RAID: ARMED_RAID_TIER,
    IncidentType.DEATHCLAW_ATTACK: IncidentRewardTier(
        caps_multiplier=1.5,
        item_kind="junk",
        item_rarity="rare",
        elite_rarity="legendary",
        elite_difficulty=8,
    ),
}


def get_reward_tier(incident_type: IncidentType) -> IncidentRewardTier:
    """Return the reward tier for an incident type."""
    return INCIDENT_REWARD_TIERS[incident_type]


def _base_caps(difficulty: int) -> int:
    return random.randint(
        game_config.combat.loot_caps_min + (difficulty - 1) * game_config.combat.loot_caps_max_per_difficulty // 2,
        game_config.combat.loot_caps_min + difficulty * game_config.combat.loot_caps_max_per_difficulty,
    )


def _catalog_item(kind: str, rarity: str) -> dict | None:
    """Roll a real catalog item, so granted loot is never a phantom name."""
    pool = game_data_store.junk_items if kind == "junk" else game_data_store.weapons
    candidates = [item for item in pool if str(item.rarity).lower() == rarity.lower()]
    if not candidates:
        return None
    chosen = random.choice(candidates)
    return {"item_type": kind, "rarity": str(chosen.rarity).lower(), "name": chosen.name}


def generate_loot(difficulty: int, incident_type: IncidentType) -> dict:
    """Generate type-tiered loot: difficulty-scaled caps plus a catalog item."""
    tier = get_reward_tier(incident_type)
    caps = int(_base_caps(difficulty) * tier.caps_multiplier)

    items: list[dict] = []
    if tier.item_kind and tier.item_rarity:
        rarity = tier.elite_rarity if tier.elite_rarity and difficulty >= tier.elite_difficulty else tier.item_rarity
        item = _catalog_item(tier.item_kind, rarity)
        if item:
            items.append(item)

    return {"caps": caps, "items": items}


def dweller_combat_power(dwellers: list[Dweller]) -> float:
    """Calculate total combat power of dwellers."""
    return total_combat_power(dwellers)


def split_damage(incoming: int, count: int) -> list[int]:
    """Split integer damage across `count` defenders: base each, remainder to the first ones."""
    if count <= 0:
        return []
    incoming = max(0, int(incoming))
    base, remainder = divmod(incoming, count)
    return [base + (1 if index < remainder else 0) for index in range(count)]


def split_proportional(total: float, weights: list[float]) -> list[int]:
    """Split `total` into integer shares proportional to `weights`, summing to int(total).

    Damage to the threat is computed from the responders' combined power, so the
    per-attacker lines are a display attribution of that same total.
    """
    total_int = round(total)
    weight_sum = sum(weights)
    if total_int <= 0 or weight_sum <= 0:
        return [0] * len(weights)
    raw = [total_int * weight / weight_sum for weight in weights]
    shares = [int(value) for value in raw]
    remainder = total_int - sum(shares)
    order = sorted(range(len(raw)), key=lambda index: raw[index] - shares[index], reverse=True)
    for index in order[:remainder]:
        shares[index] += 1
    return shares


def raider_power(difficulty: int) -> float:
    """Calculate raider power based on difficulty."""
    return difficulty * game_config.combat.base_raider_power


def damage_to_dwellers(raider_power: float, seconds: int) -> float:
    """Calculate damage dealt to dwellers per tick."""
    return raider_power / game_config.combat.incident_threat_damage_divisor * seconds


def damage_to_raiders(dweller_power: float, seconds: int) -> float:
    """Calculate damage dealt to raiders per tick."""
    damage_per_second = dweller_power / 5  # Dwellers deal 20% of their power per second
    return damage_per_second * seconds


def threat_health(incident_type: IncidentType, threat_power: float) -> float:
    """Effective threat health for progress denominators; incoming damage keeps raw power."""
    multiplier = game_config.combat.incident_threat_health_multipliers.get(incident_type.value, 1.0)
    return threat_power * multiplier


def containment_damage(hazard_power: float, seconds: int) -> float:
    """A contained hazard harms occupants more slowly than an armed attack."""
    return damage_to_dwellers(hazard_power, seconds) / 2


def containment_progress(dweller_power: float, hazard_power: float, seconds: int) -> float:
    """Return fractional containment progress, where one fully contains a hazard."""
    return dweller_power / max(1, hazard_power) * seconds / game_config.combat.incident_containment_progress_divisor


def containment_threat_floor(dweller_power: float, seconds: int) -> float:
    """Threat health needed to make containment take at least the configured rounds."""
    min_rounds = game_config.combat.incident_containment_min_rounds
    return dweller_power * seconds * min_rounds / game_config.combat.incident_containment_progress_divisor
