"""Game balance configuration (Pydantic Settings); every value can be overridden via
environment variables, e.g. INCIDENT_SPAWN_CHANCE=0.10.
"""

import logging
from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, NonNegativeInt, ValidationInfo, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.core.enums import IncidentType, RarityEnum, SPECIALEnum, VaultModeEnum, WeaponTypeEnum
from app.core.grid_config import (
    GRID_BUILD_X_MAX,
    GRID_BUILD_Y_MAX,
    GRID_X_MAX,
    GRID_X_MIN,
    GRID_Y_MAX,
    GRID_Y_MIN,
)
from app.options.factions import faction_restrictions
from app.options.races import STATE_OF_BEING_OPTIONS, RaceOption

__all__ = [
    "GRID_BUILD_X_MAX",
    "GRID_BUILD_Y_MAX",
    "GRID_X_MAX",
    "GRID_X_MIN",
    "GRID_Y_MAX",
    "GRID_Y_MIN",
]

logger = logging.getLogger(__name__)

NonNegativeStrictInt = Annotated[int, Field(strict=True, ge=0)]


class GameLoopConfig(BaseSettings):
    """Game loop timing configuration."""

    model_config = SettingsConfigDict(env_prefix="GAME_LOOP_")

    tick_interval: int = Field(default=60, description="Seconds between game ticks", ge=1, le=300)
    max_offline_catchup: int = Field(
        default=3600, description="Maximum seconds to catch up after offline (1 hour)", ge=0, le=86400
    )
    # Cadence by owner activity (#1134): most ticking vaults have not been opened in weeks.
    idle_after_hours: int = Field(
        default=24, description="Hours without the owner before a vault ticks at idle_tick_interval", ge=1
    )
    idle_tick_interval: int = Field(
        default=900, description="Seconds between ticks of an idle vault; each tick covers the elapsed time", ge=60
    )
    frozen_after_days: int = Field(
        default=7,
        description="Days without the owner before a vault stops ticking; their return resumes it with the capped catch-up",
        ge=1,
    )
    arena_tick_seconds: int = Field(
        default=2, description="Seconds between arena fight ticks (independent of the vault round)", ge=1, le=60
    )
    incident_tick_seconds: int = Field(
        default=2, description="Seconds between incident combat ticks (independent of the vault round)", ge=1, le=60
    )
    arena_countdown_seconds: int = Field(
        default=3,
        description="Countdown between pressing the arena FIGHT button and the first combat tick",
        ge=0,
        le=30,
    )


class IncidentConfig(BaseSettings):
    """Incident spawn and progression configuration."""

    model_config = SettingsConfigDict(env_prefix="INCIDENT_")

    room_rate_tiers: list[Annotated[list[float], Field(min_length=2, max_length=2)]] = Field(
        default=[[15, 1.0], [30, 2.0], [9999, 4.0]],
        min_length=1,
        description="Max rooms (transit included) to incidents per hour, first match wins; starter vaults see one per hour, developed ones one per quarter",
    )
    min_vault_population: int = Field(default=5, description="Minimum dwellers required for incidents", ge=0)
    deathclaw_min_population: int = Field(
        default=60, description="Living dwellers required before Deathclaw attacks can spawn in standard mode", ge=0
    )
    deathclaw_min_population_survival: int = Field(
        default=35, description="Living dwellers required before Deathclaw attacks can spawn in survival mode", ge=0
    )
    synth_raid_min_population: int = Field(
        default=40, description="Living dwellers required before synth raids can spawn in standard mode", ge=0
    )
    synth_raid_min_population_survival: int = Field(
        default=25, description="Living dwellers required before synth raids can spawn in survival mode", ge=0
    )
    spread_duration: int = Field(default=60, description="Seconds before incident spreads to adjacent rooms", ge=10)
    max_spread_count: int = Field(
        default=0, description="Maximum incident spreads; temporarily disabled for balance", ge=0, le=10
    )
    door_push_count: int = Field(
        default=2,
        description="How many rooms past the vault door an attack may push into; 0 keeps it there",
        ge=0,
        le=10,
    )
    door_push_seconds: int = Field(
        default=20, description="Seconds defenders have in each room before the attackers push on", ge=2
    )
    door_push_min_defenders: int = Field(
        default=2, description="Healthy adults a room needs before attackers break through into it mid-fight", ge=1
    )
    door_hold_seconds_per_tier: int = Field(
        default=15, description="Seconds each vault door upgrade keeps attackers outside before the fight starts", ge=0
    )
    door_difficulty_per_tier: int = Field(
        default=1, description="Difficulty each vault door upgrade takes off an attack that comes through it", ge=0
    )
    response_grace_seconds: int = Field(
        default=120,
        description="Seconds after spawn during which an undefended incident waits for responders instead of spreading or failing",
        ge=0,
    )
    max_active_incidents: int = Field(
        default=5, description="Maximum number of active incidents per vault", ge=1, le=20
    )
    spawn_cooldown_seconds: int = Field(
        default=120, description="Minimum seconds between incident spawns", ge=0, le=600
    )
    spawn_presence_seconds: int = Field(
        default=90,
        description="Spawns require a vault-view heartbeat within this window, so background tabs start nothing",
        ge=0,
    )
    ghoul_glow_heal_fraction: float = Field(
        default=0.5,
        ge=0.0,
        le=1.0,
        description="Share of an irradiating incident's radiation magnitude that heals a ghoul instead of dosing them",
    )

    difficulty_fire: tuple[int, int] = (2, 4)
    difficulty_radroach: tuple[int, int] = (1, 3)
    difficulty_mole_rat: tuple[int, int] = (2, 5)
    difficulty_raider: tuple[int, int] = (4, 7)
    difficulty_feral_ghoul: tuple[int, int] = (5, 8)
    difficulty_radscorpion: tuple[int, int] = (3, 6)
    difficulty_deathclaw: tuple[int, int] = (8, 10)

    # Spawn weights (higher = more common)
    weight_fire: int = 20
    weight_radroach: int = 30
    weight_mole_rat: int = 25
    weight_radscorpion: int = 12
    weight_raider: int = 10
    # Off until no pod of the release before the synth raid can still read the new type; 3 is the intended weight.
    weight_synth_raid: int = 0
    weight_feral_ghoul: int = 5
    weight_deathclaw: int = 2

    def get_difficulty_range(self, incident_type: IncidentType) -> tuple[int, int]:
        """Get difficulty range for incident type."""
        difficulty_map = {
            IncidentType.FIRE: self.difficulty_fire,
            IncidentType.RADROACH_INFESTATION: self.difficulty_radroach,
            IncidentType.MOLE_RAT_ATTACK: self.difficulty_mole_rat,
            IncidentType.RADSCORPION_ATTACK: self.difficulty_radscorpion,
            IncidentType.RAIDER_ATTACK: self.difficulty_raider,
            IncidentType.SYNTH_RAID: self.difficulty_raider,
            IncidentType.FERAL_GHOUL_ATTACK: self.difficulty_feral_ghoul,
            IncidentType.DEATHCLAW_ATTACK: self.difficulty_deathclaw,
        }
        return difficulty_map.get(incident_type, (1, 5))

    def get_min_population(self, incident_type: IncidentType, mode: str = VaultModeEnum.STANDARD.value) -> int:
        """Living dwellers a vault must have before this threat may be rolled."""
        if incident_type == IncidentType.DEATHCLAW_ATTACK:
            if mode == VaultModeEnum.SURVIVAL.value:
                return self.deathclaw_min_population_survival
            return self.deathclaw_min_population
        if incident_type == IncidentType.SYNTH_RAID:
            if mode == VaultModeEnum.SURVIVAL.value:
                return self.synth_raid_min_population_survival
            return self.synth_raid_min_population
        return 0

    def get_spawn_weights(
        self, population: int | None = None, mode: str = VaultModeEnum.STANDARD.value
    ) -> dict[IncidentType, int]:
        """Spawn weights, optionally limited to threats a population qualifies for.

        population=None returns the full balance table (display/CLI); a living population drops
        threats whose minimum the vault has not reached.
        """
        weights = {
            IncidentType.FIRE: self.weight_fire,
            IncidentType.RADROACH_INFESTATION: self.weight_radroach,
            IncidentType.MOLE_RAT_ATTACK: self.weight_mole_rat,
            IncidentType.RADSCORPION_ATTACK: self.weight_radscorpion,
            IncidentType.RAIDER_ATTACK: self.weight_raider,
            IncidentType.SYNTH_RAID: self.weight_synth_raid,
            IncidentType.FERAL_GHOUL_ATTACK: self.weight_feral_ghoul,
            IncidentType.DEATHCLAW_ATTACK: self.weight_deathclaw,
        }
        if population is None:
            return weights
        return {
            incident_type: weight
            for incident_type, weight in weights.items()
            if population >= self.get_min_population(incident_type, mode)
        }

    def get_spawn_rate(self, room_count: int) -> float:
        """Hourly spawn rate for a vault's room count (first tier whose cap fits)."""
        for cap, rate in self.room_rate_tiers:
            if room_count <= cap:
                return rate
        return self.room_rate_tiers[-1][1]

    @field_validator("room_rate_tiers")
    @classmethod
    def validate_room_rate_tiers(cls, tiers: list[list[float]]) -> list[list[float]]:
        """Require non-empty [cap, rate] tiers with strictly ascending caps and non-negative rates."""
        previous_cap = float("-inf")
        for tier in tiers:
            cap, rate = tier
            if cap <= previous_cap:
                raise ValueError("room_rate_tiers caps must ascend")
            if rate < 0:
                raise ValueError("room_rate_tiers rates must be non-negative")
            previous_cap = cap
        return tiers

    def pushes_inward(self, incident_type: IncidentType) -> bool:
        """Attackers that move through the vault as one group; a Deathclaw stays at the door."""
        return incident_type.value in self.vault_door_incidents and incident_type != IncidentType.DEATHCLAW_ATTACK

    @property
    def vault_door_incidents(self) -> set[str]:
        """Incidents that spawn at vault door (0,0) - external threats."""
        return {
            IncidentType.RAIDER_ATTACK.value,
            IncidentType.SYNTH_RAID.value,
            IncidentType.DEATHCLAW_ATTACK.value,
            IncidentType.FERAL_GHOUL_ATTACK.value,
        }


class VaultEventConfig(BaseSettings):
    """Random vault event spawn and reward configuration (Phase 5)."""

    model_config = SettingsConfigDict(env_prefix="VAULT_EVENT_")

    spawn_chance_per_hour: float = Field(
        default=0.05, description="5% chance per hour for a random vault event", ge=0.0, le=1.0
    )
    min_vault_population: int = Field(default=3, description="Minimum dwellers required for vault events", ge=0)

    # Spawn weights (higher = more common)
    weight_resource_cache: int = 40
    weight_wanderer: int = 35
    weight_raider_scout: int = 25

    resource_cache_caps_min: int = 25
    resource_cache_caps_max: int = 100
    wanderer_caps_min: int = 10
    wanderer_caps_max: int = 50


_DEFAULT_WEAPON_STAT_WEIGHTS: dict[str, dict[str, float]] = {
    "melee": {"strength": 0.3, "agility": 0.3, "endurance": 0.15, "luck": 0.15},
    "gun": {"perception": 0.3, "agility": 0.3, "luck": 0.15, "strength": 0.15},
    "energy": {"intelligence": 0.3, "perception": 0.3, "endurance": 0.15, "luck": 0.15},
    "heavy": {"strength": 0.3, "endurance": 0.3, "perception": 0.15, "agility": 0.15},
    "unarmed": {
        "strength": 0.2,
        "perception": 0.1,
        "endurance": 0.1,
        "agility": 0.1,
        "luck": 0.1,
    },
}

_SPECIAL_KEYS: frozenset[str] = frozenset(e.value for e in SPECIALEnum)

_REQUIRED_WEAPON_TYPES: frozenset[str] = frozenset({e.value for e in WeaponTypeEnum} | {"unarmed"})


class CombatConfig(BaseSettings):
    """Combat and loot configuration."""

    model_config = SettingsConfigDict(env_prefix="COMBAT_")

    base_raider_power: int = Field(default=10, description="Power per difficulty level", ge=1)
    # Incident combat pacing (balance pass — see docs/backend/BALANCE_PLAYTEST.md §3a).
    # Dwellers take ``threat_power / divisor`` damage per second, so a higher divisor
    # softens routine incidents without changing the win race (progress vs. difficulty).
    incident_threat_damage_divisor: int = Field(
        default=18,
        description="Seconds of dweller-damage from one unit of threat power (higher = softer incidents)",
        ge=1,
    )
    # A fire/containment hazard fills at ``power / threat * seconds / divisor``; a higher divisor makes containment
    # take more rounds, so the fight is long enough to react to.
    incident_containment_progress_divisor: int = Field(
        default=50,
        description="Seconds of equal-power response per unit of containment progress (higher = longer fires)",
        ge=1,
    )
    # Containment cannot be finished faster than this many rounds regardless of crew power:
    # threat health is floored relative to responder power. Damage to dwellers still uses raw
    # threat, so this only sets pacing. Fire and Deathclaw are intentionally absent from the
    # type multiplier above.
    incident_containment_min_rounds: int = Field(
        default=10,
        ge=1,
        le=120,
        description="Minimum containment rounds; floors threat health relative to responder power",
    )
    # Tankier mid-tier threats without raising their damage: the multiplier applies only to progress denominators, so
    # fights last longer while incoming damage is unchanged. Fire and Deathclaw are intentionally absent.
    incident_threat_health_multipliers: dict[str, Annotated[float, Field(gt=0, allow_inf_nan=False)]] = Field(
        default_factory=lambda: {
            IncidentType.RAIDER_ATTACK.value: 2.0,
            IncidentType.SYNTH_RAID.value: 2.0,
            IncidentType.FERAL_GHOUL_ATTACK.value: 2.0,
            IncidentType.MOLE_RAT_ATTACK.value: 2.0,
        },
        description="Per-incident threat-health multiplier for progress denominators (higher = tankier)",
    )
    # Per weapon-type SPECIAL weights for combat_power (keys: weapon type value or "unarmed").
    # Primary stats ~0.3, secondary ~0.15, unused 0; unarmed is a body spread with a strength lean
    # and no INT/CHA — a dumb mutant must not punch softer than a clever one.
    weapon_stat_weights: dict[str, dict[str, float]] = Field(
        default=_DEFAULT_WEAPON_STAT_WEIGHTS,
        description='SPECIAL weights per weapon type, e.g. COMBAT_WEAPON_STAT_WEIGHTS=\'{"melee": {"strength": 0.3}}\'',
    )
    # Fists are a real weapon: unarmed attack power is effective Strength times this knob.
    unarmed_damage_per_strength: float = Field(
        default=1.0, ge=0.0, description="Unarmed damage per point of effective Strength"
    )
    level_bonus_multiplier: int = Field(default=2, ge=0)
    arena_morale_bonus: int = Field(
        default=1, ge=0, le=100, description="Happiness every living dweller gains when an arena match finishes"
    )
    arena_morale_cooldown_seconds: int = Field(
        default=3600, ge=0, description="Per-vault window during which further arena finishes grant no morale"
    )

    @field_validator("weapon_stat_weights", mode="before")
    @classmethod
    def validate_weapon_stat_weights(cls, v: dict[str, dict[str, float]] | None) -> dict[str, dict[str, float]]:
        """Deep-merge partial env overrides with defaults and validate SPECIAL keys."""
        if v is None:
            return _DEFAULT_WEAPON_STAT_WEIGHTS
        if not isinstance(v, dict):
            raise TypeError("weapon_stat_weights must be a dict")
        merged = {k: dict(val) for k, val in _DEFAULT_WEAPON_STAT_WEIGHTS.items()}
        for weapon_type, weights in v.items():
            if not isinstance(weights, dict):
                raise TypeError(f"weapon type '{weapon_type}' must map to a dict of SPECIAL weights")
            if weapon_type not in _REQUIRED_WEAPON_TYPES:
                raise ValueError(f"Invalid weapon type {weapon_type!r}")
            for stat, weight in weights.items():
                if stat not in _SPECIAL_KEYS:
                    raise ValueError(f"Invalid SPECIAL stat '{stat}' for weapon type '{weapon_type}'")
                if not isinstance(weight, (int, float)) or not 0 <= float(weight) <= 1:
                    raise ValueError(f"Weight for {weapon_type}.{stat} must be a number in [0, 1]")
            merged[weapon_type] = {**merged[weapon_type], **weights}
        return merged

    loot_caps_min: int = Field(default=25, ge=0)
    loot_caps_max_per_difficulty: int = Field(default=50, ge=0)
    caps_reward_base: int = Field(default=50, ge=0)
    caps_reward_per_difficulty: int = Field(default=20, ge=0)

    weapon_drop_chance: float = Field(default=0.15, ge=0.0, le=1.0)
    outfit_drop_chance: float = Field(default=0.10, ge=0.0, le=1.0)
    junk_drop_chance: float = Field(default=0.30, ge=0.0, le=1.0)

    xp_per_difficulty: int = Field(default=30, description="Base XP per difficulty level", ge=0)
    perfect_bonus_multiplier: float = Field(default=1.5, description="50% bonus for no damage", ge=1.0)


class HealthConfig(BaseSettings):
    """Health and needs configuration."""

    model_config = SettingsConfigDict(env_prefix="HEALTH_")

    regen_per_tick: int = Field(default=5, description="HP per 60s when safe and fed", ge=0)
    starvation_threshold: float = Field(default=0.0, description="Food % below which no regen", ge=0.0, le=1.0)
    dehydration_threshold: float = Field(default=0.0, description="Water % below which no regen", ge=0.0, le=1.0)

    # Radiation saturates at the dweller's own max health, so the health ceiling bottoms out at 1 HP instead of the
    # bar overflowing past the health pool.
    water_deprivation_enabled: bool = Field(
        default=True, description="Whether zero water accrues deprived time and irradiates dwellers"
    )
    hunger_grace_minutes: int = Field(default=60, description="Minutes at zero food before dwellers are hungry", ge=0)
    thirst_grace_minutes: int = Field(default=30, description="Minutes at zero water before dwellers are thirsty", ge=0)
    hungry_output_multiplier: float = Field(
        default=0.7, description="Crew output while hungry or thirsty", ge=0.0, le=1.0
    )
    food_erosion_fraction_per_min: float = Field(
        default=0.0010, description="Share of max health lost per deprived food minute (0.1%)", ge=0.0
    )
    water_radiation_fraction_per_min: float = Field(
        default=0.0015, description="Share of max health added as radiation per deprived water minute (0.15%)", ge=0.0
    )
    deprivation_hp_floor_fraction: float = Field(
        default=0.25,
        description="Deprivation never takes health or the radiation ceiling below this share of max health",
        ge=0.0,
        le=1.0,
    )
    recovery_radaways_per_dweller: int = Field(
        default=1, description="RadAway used on each irradiated dweller by the recovery action", ge=0
    )
    recovery_stimpaks_per_dweller: int = Field(
        default=1, description="Stimpack used on each irradiated dweller by the recovery action", ge=0
    )
    radaway_removal_percent: float = Field(
        default=0.5,
        description="Share of max health worth of RAD removed per RadAway (always at least 1)",
        gt=0.0,
        le=1.0,
    )
    radaway_auto_use_threshold_pct: float = Field(
        default=0.25,
        description="Share of max health lost to RAD that triggers auto RadAway use in the wasteland",
        gt=0.0,
        le=1.0,
    )
    stimpack_heal_percent: float = Field(
        default=0.4, description="Share of max health restored per stimpack", gt=0.0, le=1.0
    )


class HappinessConfig(BaseSettings):
    """Happiness system configuration."""

    model_config = SettingsConfigDict(env_prefix="HAPPINESS_")

    high_health_threshold: float = Field(default=0.8, ge=0.0, le=1.0)
    critical_resource_threshold: float = Field(default=0.05, ge=0.0, le=1.0)
    radiation_penalty_threshold: int = Field(default=50, description="RAD level above which happiness drops", ge=0)

    # Sentiment to happiness delta mapping (sentiment -5..+5 → delta -10..+10)
    sentiment_delta_mapping: dict[Annotated[int, Field(ge=-5, le=5)], Annotated[int, Field(ge=-10, le=10)]] = Field(
        default_factory=lambda: {
            -5: -10,
            -4: -8,
            -3: -6,
            -2: -4,
            -1: -2,
            0: 0,
            1: 2,
            2: 4,
            3: 6,
            4: 8,
            5: 10,
        },
        description="Lookup table mapping sentiment score (-5..+5) to happiness delta (-10..+10)",
    )

    # Contentment targets: happiness settles at the sum of these parts.
    # They are target contributions, not per-tick rates; target_drift is the share of the gap closed per tick.
    target_drift: float = Field(
        default=0.05, description="Share of the gap to the target closed per tick", ge=0.0, le=1.0
    )
    target_base: float = Field(default=40.0)
    target_working: float = Field(default=15.0)
    target_training: float = Field(default=5.0)
    target_healthy: float = Field(default=5.0)
    target_living_quarters: float = Field(default=10.0)
    target_radio_room: float = Field(default=10.0)
    target_radio_broadcast: float = Field(default=7.0)
    target_partner: float = Field(default=10.0)
    target_high_resources: float = Field(default=5.0)
    target_low_resources: float = Field(default=-25.0)
    target_critical_resources: float = Field(default=-45.0)
    target_incident: float = Field(default=-15.0)
    target_idle: float = Field(default=-15.0)
    target_irradiated: float = Field(default=-10.0)
    target_combat: float = Field(default=-15.0)
    target_pet: float = Field(default=10.0)
    target_discomfort_step: float = Field(default=-5.0, description="Target cost per discomfort severity step")
    target_rival: float = Field(default=-10.0)
    target_rival_max: int = Field(default=2, ge=1)

    def get_happiness_delta(self, sentiment: int) -> int:
        """Map a sentiment score (-5..+5) to a happiness delta (-10..+10); 0 when unmapped."""
        return self.sentiment_delta_mapping.get(sentiment, 0)


class TrainingConfig(BaseSettings):
    """Training system configuration."""

    model_config = SettingsConfigDict(env_prefix="TRAINING_")

    base_duration_seconds: int = Field(default=7200, description="2 hours base", ge=60)
    per_level_increase_seconds: int = Field(default=1800, description="30 min per stat level", ge=0)

    # Tier speed multipliers (lower = faster)
    tier_1_multiplier: float = Field(default=1.0, ge=0.1, le=2.0)
    tier_2_multiplier: float = Field(default=0.75, ge=0.1, le=2.0)
    tier_3_multiplier: float = Field(default=0.6, ge=0.1, le=2.0)

    elder_duration_multiplier: float = Field(
        default=1.5, ge=1.0, le=5.0, description="Elder training takes this multiple of the normal duration"
    )

    special_stat_min: int = Field(default=1, ge=1)
    special_stat_max: int = Field(default=10, ge=1)

    def get_tier_multiplier(self, tier: int) -> float:
        """Get training speed multiplier for room tier."""
        multipliers = {
            1: self.tier_1_multiplier,
            2: self.tier_2_multiplier,
            3: self.tier_3_multiplier,
        }
        return multipliers.get(tier, 1.0)


class BarbershopConfig(BaseSettings):
    """Barbershop appearance-change configuration."""

    model_config = SettingsConfigDict(env_prefix="BARBERSHOP_")

    skin_change_cost: int = Field(default=200, description="Caps charged for a skin-tone change", ge=0)
    hair_change_cost: int = Field(default=250, description="Caps for a haircut or hair color", ge=0)
    dye_surcharge: int = Field(default=150, description="Additional caps for a new gradient dye", ge=0)


class ResourceConfig(BaseSettings):
    """Resource production and consumption configuration."""

    model_config = SettingsConfigDict(env_prefix="RESOURCE_")

    base_production_rate: float = Field(
        default=0.00020,
        description=(
            "Per SPECIAL point per second for food and water, calibrated for the 60-second game tick. "
            "Balance wave 3 (issue #1456): measured against both seeded layouts, the boosted diner is the binding "
            "case because one of its three slots is a half-rate apprentice. At 0.00020 with consumption 0.14/min "
            "the boosted diner nets ~1.2x and the bare starter nets well above parity; the scarcity lever is the "
            "stock buffer, not the staffing ratio. See docs/backend/BALANCE_WAVE_3.md."
        ),
        ge=0.0,
    )
    power_production_rate: float = Field(
        default=0.00040,
        description=(
            "Per SPECIAL point per second for power rooms. Split from base_production_rate so power tension is "
            "tuned independently of food and water: 0.00040 puts the standard seed at ~1.43x surplus against its "
            "seeded draw, while boosted starts stay power-rich by design (balance wave 3)."
        ),
        ge=0.0,
    )
    happiness_output_per_point: float = Field(
        default=0.005,
        description=(
            "Output change per happiness point away from the neutral 50: ±0.5%/point, so a neglected worker at 25 "
            "produces 12.5% less and a delighted one at 85 produces 17.5% more. Set to 0 to switch the mechanic off."
        ),
    )
    medical_production_rate: float = Field(
        default=0.01, description="Per INT point per second for Medbay/Science Lab only", ge=0.0
    )
    junior_worker_output_multiplier: float = Field(
        default=0.5,
        description="A youth junior worker's production contribution as a fraction of a mature worker's",
        ge=0.0,
        le=1.0,
    )
    tier_1_multiplier: float = Field(default=1.0, ge=0.0)
    tier_2_multiplier: float = Field(default=1.5, ge=0.0)
    tier_3_multiplier: float = Field(default=2.0, ge=0.0)

    power_consumption_rate: float = Field(
        default=0.19 / 60, description="Per room per size per tier per second", ge=0.0
    )
    food_consumption_per_dweller: float = Field(default=0.14 / 60, description="Per dweller per second", ge=0.0)
    water_consumption_per_dweller: float = Field(default=0.14 / 60, description="Per dweller per second", ge=0.0)

    offline_reserve_fraction: float = Field(default=0.25, ge=0.0, le=1.0)

    low_threshold: float = Field(default=0.2, description="20% of max", ge=0.0, le=1.0)
    critical_threshold: float = Field(default=0.05, description="5% of max", ge=0.0, le=1.0)

    destroy_room_refund_rate: float = Field(
        default=0.5, description="Percentage of room cost refunded when destroyed", ge=0.0, le=1.0
    )

    def get_tier_multiplier(self, tier: int) -> float:
        """Get production multiplier for room tier."""
        multipliers = {
            1: self.tier_1_multiplier,
            2: self.tier_2_multiplier,
            3: self.tier_3_multiplier,
        }
        return multipliers.get(tier, 1.0)


class RelationshipConfig(BaseSettings):
    """Relationship and compatibility configuration."""

    model_config = SettingsConfigDict(env_prefix="RELATIONSHIP_")

    affinity_increase_per_tick: int = Field(default=2, description="Affinity gain when in same room", ge=0)
    affinity_loss_per_tick: int = Field(default=1, description="Base affinity loss when chemistry is poor", ge=0)
    affinity_max_loss_per_tick: int = Field(default=2, description="Upper bound on affinity lost per tick", ge=1)
    apart_affinity_decay_per_tick: int = Field(
        default=1, description="Affinity lost per tick by pairs that do not share a room", ge=0
    )
    petition_grace_ticks: int = Field(
        default=3, description="Ticks a petition case may sit unruled before it costs affinity", ge=0
    )
    neglected_case_affinity_decay: int = Field(
        default=2, description="Affinity lost per tick by an ignored case past the grace", ge=0
    )
    charisma_affinity_rate: float = Field(
        default=0.08, description="Affinity multiplier change per effective Charisma point away from baseline 5", ge=0.0
    )
    charisma_affinity_min_multiplier: float = Field(
        default=0.5, description="Floor for the Charisma affinity multiplier", ge=0.0
    )
    charisma_affinity_max_multiplier: float = Field(
        default=1.6, description="Ceiling for the Charisma affinity multiplier", ge=1.0
    )
    charisma_chemistry_weight: float = Field(
        default=0.03, description="Chemistry shift per effective Charisma point away from baseline 5", ge=0.0
    )
    same_race_affinity_multiplier: float = Field(
        default=1.25, description="Affinity rate multiplier when both dwellers share a race", ge=0.0
    )
    cross_race_affinity_multiplier: float = Field(
        default=0.75, description="Affinity rate multiplier when dwellers have different races", ge=0.0
    )
    race_chemistry_bonus: float = Field(
        default=0.05, description="Chemistry shift for a shared race (subtracted when races differ)", ge=0.0, le=1.0
    )
    affinity_drift_threshold: float = Field(
        default=0.5, description="Chemistry at or below which a co-located pair drifts apart", ge=0.0, le=1.0
    )
    romantic_demotion_threshold: int = Field(
        default=60, description="Affinity below which romantic pairs drop to friend", ge=0, le=100
    )
    friend_demotion_threshold: int = Field(
        default=45, description="Affinity below which friends drop to acquaintance", ge=0, le=100
    )
    rival_recovery_threshold: int = Field(
        default=10, description="Affinity at which a rival returns to acquaintance", ge=0, le=100
    )
    rival_production_penalty: float = Field(
        default=0.10, description="Production fraction lost per rival pair in a room", ge=0.0, le=1.0
    )
    rival_happiness_penalty: float = Field(
        default=1.0, description="Happiness lost per co-located rival per 60s tick", ge=0.0
    )
    romance_threshold: int = Field(default=70, description="Affinity required for romance", ge=0, le=100)
    partner_happiness_bonus: int = Field(default=10, description="Happiness bonus from having partner", ge=0)
    marriage_threshold: int = Field(default=85, description="Affinity required for marriage", ge=0, le=100)
    married_happiness_bonus: int = Field(default=15, description="Extra happiness bonus from being married", ge=0)

    max_special_diff: int = Field(
        default=70, description="Maximum SPECIAL stat difference for compatibility (7 stats * 10)", ge=1
    )
    max_level_diff: int = Field(default=50, description="Maximum level difference for compatibility", ge=1)

    # Compatibility weights (must sum to 1.0)
    compatibility_special_weight: float = Field(default=0.3, ge=0.0, le=1.0)
    compatibility_happiness_weight: float = Field(default=0.2, ge=0.0, le=1.0)
    compatibility_level_weight: float = Field(default=0.2, ge=0.0, le=1.0)
    compatibility_proximity_weight: float = Field(default=0.3, ge=0.0, le=1.0)

    @field_validator("compatibility_proximity_weight")
    @classmethod
    def validate_weights_sum(cls, v: float, info) -> float:
        """Ensure compatibility weights sum to 1.0."""
        weights = [
            info.data.get("compatibility_special_weight", 0.3),
            info.data.get("compatibility_happiness_weight", 0.2),
            info.data.get("compatibility_level_weight", 0.2),
            v,
        ]
        total = sum(weights)
        if not 0.99 <= total <= 1.01:  # Allow small floating point error
            raise ValueError(f"Compatibility weights must sum to 1.0, got {total}")
        return v

    @model_validator(mode="after")
    def validate_demotion_thresholds(self) -> "RelationshipConfig":
        """Keep demotion below promotion so affinity cannot oscillate at a threshold."""
        if self.friend_demotion_threshold >= self.romantic_demotion_threshold:
            raise ValueError("friend_demotion_threshold must be below romantic_demotion_threshold")
        if self.romantic_demotion_threshold >= self.romance_threshold:
            raise ValueError("romantic_demotion_threshold must be below romance_threshold")
        return self


class BreedingConfig(BaseSettings):
    """Breeding and pregnancy configuration."""

    model_config = SettingsConfigDict(env_prefix="BREEDING_")

    conception_chance_per_tick: float = Field(
        default=0.20, description="20% chance per tick for partners in living quarters", ge=0.0, le=1.0
    )
    pregnancy_duration_hours: int = Field(default=3, description="Real-time hours", ge=1)
    birth_cooldown_hours: int = Field(
        default=6, description="Hours after delivery before the mother can conceive again", ge=0
    )
    maternal_last_name_chance: float = Field(
        default=0.2, description="20% chance baby takes mother's last name instead of father's", ge=0.0, le=1.0
    )
    trait_inheritance_variance: int = Field(default=2, description="± SPECIAL variance from parents", ge=0)
    rarity_upgrade_chance: float = Field(default=0.15, description="15% chance for higher rarity", ge=0.0, le=1.0)
    twin_chance: float = Field(
        default=0.05,
        description="Base 5% chance a birth delivers twins, raised by the mother's equipped Twins-chance pet",
        ge=0.0,
        le=1.0,
    )
    triplet_chance: float = Field(
        default=0.02,
        description="2% global chance a twin birth delivers triplets (Fallout Shelter FAQ 5.2)",
        ge=0.0,
        le=1.0,
    )
    trait_mutation_chance: float = Field(
        default=0.15,
        description="15% chance an inherited appearance trait mutates to a different valid option",
        ge=0.0,
        le=1.0,
    )

    # Adoption uses elapsed game-tick time, not a fixed chance per invocation.
    adoption_chance_per_hour: float = Field(default=0.02, ge=0.0, le=1.0)
    adoption_min_happiness: int = Field(default=60, ge=0, le=100)
    adoption_max_youth_per_family: int = Field(default=2, ge=1)

    child_growth_duration_hours: int = Field(default=60, description="Total hours from child to adult", ge=2)
    child_special_multiplier: float = Field(default=0.5, description="Children have 50% of adult stats", ge=0.0, le=1.0)
    child_consumption_multiplier: float = Field(
        default=0.7, description="Children consume 70% of adult resources", ge=0.0, le=1.0
    )


class LevelingConfig(BaseSettings):
    """Leveling and experience configuration."""

    model_config = SettingsConfigDict(env_prefix="LEVELING_")

    # XP curve: BASE * (level ^ EXPONENT)
    base_xp_requirement: int = Field(default=100, ge=1)
    xp_curve_exponent: float = Field(default=1.5, ge=1.0, le=3.0)

    hp_gain_per_level: int = Field(default=5, description="Health gained per level up", ge=1)
    elder_hp_per_level: int = Field(
        default=-2, ge=-50, le=0, description="Max health change per level-up for elders (negative = decline)"
    )
    elder_min_health: int = Field(default=25, ge=1, description="Floor for an elder's max health")
    max_level: int = Field(default=50, description="Maximum dweller level", ge=1, le=100)

    # Starting level bands for generated dwellers, canon-shaped (Fallout Shelter rare ~6-10, legendary 19-43). Commons
    # always start at level 1.
    base_max_health: int = Field(default=100, description="Max health at level 1", ge=1)
    rare_start_level_min: int = Field(default=6, ge=1)
    rare_start_level_max: int = Field(default=10, ge=1)
    legendary_start_level_min: int = Field(default=19, ge=1)
    legendary_start_level_max: int = Field(default=43, ge=1)

    exploration_xp_per_distance: int = Field(default=10, description="Per mile traveled", ge=0)
    exploration_xp_per_enemy: int = Field(default=50, description="Per enemy defeated", ge=0)
    exploration_xp_per_event: int = Field(default=20, description="Per event encountered", ge=0)
    exploration_survival_bonus: float = Field(default=0.2, description="20% bonus if >70% health", ge=0.0)
    exploration_luck_bonus: float = Field(default=0.02, description="2% per luck point", ge=0.0)

    work_xp_per_tick: int = Field(default=2, description="XP per minute working (120/hr)", ge=0)
    work_efficiency_bonus: float = Field(default=1.5, description="50% more XP at 100% efficiency", ge=1.0)


class RadioConfig(BaseSettings):
    """Radio recruitment configuration."""

    model_config = SettingsConfigDict(env_prefix="RADIO_")

    base_recruitment_rate: float = Field(default=1.0 / 360.0, description="1 recruit per 6 hours in minutes", ge=0.0)
    charisma_rate_multiplier: float = Field(default=0.05, description="+5% per charisma point", ge=0.0)
    happiness_rate_multiplier: float = Field(default=0.01, description="+1% per happiness %", ge=0.0)
    manual_recruitment_cost: int = Field(
        default=500,
        description="Base caps to recruit manually; the effective price scales with population and recent arrivals",
        ge=0,
    )
    recruit_cost_population_floor: int = Field(
        default=10, description="Population at or below which the manual recruit price stays at the base cost", ge=0
    )
    recruit_cost_population_slope: float = Field(
        default=0.02, description="Price growth per dweller above the population floor", ge=0.0
    )
    recruit_cost_max_multiplier: float = Field(
        default=3.0, description="Cap on the population multiplier applied to the manual recruit price", ge=1.0
    )
    recruit_cost_join_window_hours: int = Field(
        default=24, description="Window in hours during which arrivals still raise the manual recruit price", ge=1
    )
    recruit_cost_join_step: float = Field(
        default=0.10,
        description="Fraction the manual recruit price rises per dweller that arrived inside the join window",
        ge=0.0,
    )

    raid_chance_per_hour: float = Field(
        default=0.15,
        description="Raider-attack chance per hour while a tier-1 studio broadcasts in recruitment mode",
        ge=0.0,
        le=1.0,
    )
    raid_cooldown_seconds: int = Field(
        default=3600, description="Minimum seconds between radio-drawn raider attacks", ge=0
    )
    raid_difficulty_bonus_per_tier: int = Field(
        default=1, description="Extra raider difficulty per studio tier above 1", ge=0, le=5
    )

    tier_1_multiplier: float = Field(default=1.0, ge=0.0)
    tier_2_multiplier: float = Field(default=1.5, ge=0.0)
    tier_3_multiplier: float = Field(default=2.0, ge=0.0)

    # Happiness mode is a per-dweller saturating top-up toward happiness_floor: strongest staffed studio
    # counts fully, each additional one adds happiness_room_stack_factor of the previous studio's share,
    # the vault rate is capped at happiness_cap, and each dweller's share fades to zero at the floor.
    happiness_floor: float = Field(
        default=70.0,
        description="Contentment floor the happiness broadcast tops up toward; at or above it a dweller gets nothing",
        gt=0.0,
        le=100.0,
    )
    happiness_base: float = Field(
        default=1.2,
        description="Per-minute top-up at zero happiness from a tier-1 studio at full crew and neutral charisma",
        ge=0.0,
    )
    happiness_charisma_multiplier: float = Field(
        default=0.04, description="Crew quality gain per average charisma point above neutral", ge=0.0
    )
    happiness_charisma_neutral: float = Field(
        default=5.0, description="Average crew charisma at which broadcast quality is 1.0", ge=0.0
    )
    happiness_charisma_quality_min: float = Field(default=1.0, description="Minimum broadcast crew quality", ge=0.0)
    happiness_charisma_quality_max: float = Field(default=2.0, description="Maximum broadcast crew quality", ge=0.0)
    happiness_room_stack_factor: float = Field(
        default=0.5,
        description="Share of the previous studio's rate each additional staffed studio contributes",
        ge=0.0,
        le=1.0,
    )
    happiness_cap: float = Field(
        default=1.5,
        description="Maximum per-dweller per-minute happiness top-up across all staffed studios",
        ge=0.0,
    )

    recycle_enabled: bool = Field(default=True, description="Prefer soft-deleted dwellers when radio recruits")
    recycle_probability: float = Field(
        default=0.8, description="Probability of using a recycled dweller when pool has candidates", ge=0.0, le=1.0
    )
    recycle_min_age_days: int = Field(
        default=7, description="Minimum days since deletion before a dweller is eligible for radio recycling", ge=1
    )

    # Rarity chances for freshly recruited dwellers, keyed by the best staffed studio tier — the
    # same "best tier wins" rule as raid risk, so stacking studios raises throughput, not odds.
    # Legendary is worth a curated template, so it is the tier a player builds up to.
    rare_chance_by_tier: dict[str, float] = Field(
        default={"1": 0.04, "2": 0.08, "3": 0.12},
        description="Rare-recruit chance per staffed studio tier (best staffed tier decides)",
    )
    legendary_chance_by_tier: dict[str, float] = Field(
        default={"1": 0.0, "2": 0.005, "3": 0.015},
        description="Legendary-recruit chance per staffed studio tier (best staffed tier decides)",
    )

    def rarity_chances(self, tier: int) -> tuple[float, float]:
        """Rare and legendary recruit chances for the best staffed studio tier.

        An unknown tier falls back to tier 1, so an env override that drops a key never makes a
        studio silently rate-less.
        """
        key = str(tier)
        return (
            self.rare_chance_by_tier.get(key, self.rare_chance_by_tier.get("1", 0.0)),
            self.legendary_chance_by_tier.get(key, self.legendary_chance_by_tier.get("1", 0.0)),
        )

    def get_tier_multiplier(self, tier: int) -> float:
        """Get radio effectiveness multiplier for room tier."""
        multipliers = {
            1: self.tier_1_multiplier,
            2: self.tier_2_multiplier,
            3: self.tier_3_multiplier,
        }
        return multipliers.get(tier, 1.0)


class BioConfig(BaseSettings):
    """Procedural dweller bio and map-uncovering configuration."""

    model_config = SettingsConfigDict(env_prefix="BIO_")

    # Max visited places registered to the world map from a dweller bio, by rarity.
    # Keyed by RarityEnum value string so env overrides stay JSON-friendly.
    # Origin is always registered; only traveled history is rarity-gated, so a
    # common vault-born dweller is origin-only while a legendary knows two places.
    visited_by_rarity: dict[str, NonNegativeInt] = Field(
        default={"common": 0, "rare": 1, "legendary": 2},
        description="Max visited map places per rarity (common/rare/legendary)",
    )

    # Chance a procedurally generated bio carries an unresolved rumour about the
    # Zone (Chernobyl easter egg). 0 disables it.
    zone_rumor_chance: float = Field(
        default=0.05, ge=0.0, le=1.0, description="Chance a generated dweller bio carries a Zone rumour (0-1)"
    )

    def max_visited(self, rarity: str) -> int:
        """Resolve max visited places for a rarity value string (falls back to common)."""
        return self.visited_by_rarity.get(rarity, self.visited_by_rarity.get("common", 2))


class DeathConfig(BaseSettings):
    """Death and revival system configuration."""

    model_config = SettingsConfigDict(env_prefix="DEATH_")

    permanent_death_days: int = Field(
        default=7, description="Days after death before permanent (cannot revive)", ge=1, le=30
    )

    revival_cost_tier_1_multiplier: int = Field(default=50, description="Caps per level for levels 1-5", ge=1)
    revival_cost_tier_2_multiplier: int = Field(default=75, description="Caps per level for levels 6-10", ge=1)
    revival_cost_tier_3_multiplier: int = Field(default=100, description="Caps per level for levels 11+", ge=1)
    revival_cost_max: int = Field(default=2000, description="Maximum revival cost cap", ge=100)

    revival_health_percent: float = Field(
        default=0.5, description="Health restored as percentage of max (50%)", ge=0.1, le=1.0
    )

    def calculate_revival_cost(self, level: int) -> int:
        """Tiered revival cost: levels 1-5 cost level x 50, 6-10 level x 75, 11+ level x 100
        (capped at 2000). Raises ValueError below level 1.
        """
        if level <= 5:
            cost = level * self.revival_cost_tier_1_multiplier
        elif level <= 10:
            cost = level * self.revival_cost_tier_2_multiplier
        else:
            cost = level * self.revival_cost_tier_3_multiplier

        return min(cost, self.revival_cost_max)


class DwellerConfig(BaseSettings):
    """Dweller creation and attribute configuration."""

    model_config = SettingsConfigDict(env_prefix="DWELLER_")

    # Starting stats for boosted dwellers (lunchbox legendary)
    boosted_stat_value: int = Field(
        default=5, description="Starting SPECIAL stat value for boosted dwellers", ge=1, le=10
    )

    # Race distribution for generated dwellers — global (standard and boosted vaults share it). Env:
    # DWELLER_RACE_WEIGHTS='{"human":85,"ghoul":7,...}'.
    race_weights: dict[str, int] = Field(
        default_factory=lambda: {"human": 85, "ghoul": 7, "synth": 5, "super_mutant": 3},
        description="Seeded race roll weights; keys must cover every RaceOption",
    )

    state_weights: dict[str, dict[str, int]] = Field(
        default_factory=lambda: {
            "ghoul": {"sane": 70, "wild": 22, "feral": 8},
            "super_mutant": {"mild": 55, "average": 35, "behemoth": 10},
            "synth": {"gen_3": 70, "gen_2": 22, "gen_1": 8},
        },
        description=(
            "State-of-being roll weights per non-human race; keys must cover every state. "
            "The more human-passing state should dominate."
        ),
    )

    # Faction-weighting policy: humans stay lore-coherent with vault_dweller dominant (strictly largest weight,
    # enforced below). Non-human races draw uniformly from faction_restrictions[race] (options/factions.py) — the
    # canonical table is not duplicated here.
    human_faction_weights: dict[str, int] = Field(
        default_factory=lambda: {
            "vault_dweller": 70,
            "brotherhood_of_steel": 5,
            "minutemen": 5,
            "ncr": 4,
            "raiders": 3,
            "children_of_atom": 2,
            "the_institute": 2,
            "railroad": 2,
            "enclave": 1,
            "caesars_legion": 1,
            "none": 5,
        },
        description="Faction roll weights for human dwellers; vault_dweller must dominate",
    )

    @field_validator("race_weights", "human_faction_weights", mode="before")
    @classmethod
    def _validate_weight_map(cls, value: Any, info: ValidationInfo) -> dict[str, int]:
        """Strictly validate weight maps before rng.choices sees them.

        race_weights must cover every RaceOption; human_faction_weights may be a subset of
        faction_restrictions but must keep vault_dweller dominant. Keys are normalized; weights
        must be integers >= 0 with a positive total.
        """
        if info.field_name == "race_weights":
            valid_keys = {race.value for race in RaceOption}
            label = "race"
        else:
            valid_keys = {faction.value for faction in faction_restrictions[RaceOption.HUMAN]}
            label = "faction"
        if not isinstance(value, dict):
            raise TypeError(f"{info.field_name} must be a mapping of {label} name to integer weight")
        normalized: dict[str, int] = {}
        for raw_key, raw_weight in value.items():
            key = str(raw_key).strip().lower().replace(" ", "_").replace("-", "_")
            if key not in valid_keys:
                raise ValueError(
                    f"Unknown {label} '{raw_key}' in {info.field_name}; valid {label}s: {sorted(valid_keys)}"
                )
            if isinstance(raw_weight, bool) or not isinstance(raw_weight, int) or raw_weight < 0:
                raise ValueError(f"{info.field_name}['{key}'] must be a non-negative integer, got {raw_weight!r}")
            normalized[key] = raw_weight
        if info.field_name == "race_weights":
            if missing := valid_keys - normalized.keys():
                raise ValueError(f"{info.field_name} is missing required races: {sorted(missing)}")
        elif normalized.get("vault_dweller", 0) <= max(
            (weight for key, weight in normalized.items() if key != "vault_dweller"), default=0
        ):
            raise ValueError(f"{info.field_name} must keep 'vault_dweller' dominant (strictly largest weight)")
        if sum(normalized.values()) <= 0:
            raise ValueError(f"{info.field_name} must have a positive total weight")
        return normalized

    @field_validator("state_weights", mode="before")
    @classmethod
    def _validate_state_weights(cls, value: Any) -> dict[str, dict[str, int]]:
        expected = {race.value: {state.value for state in states} for race, states in STATE_OF_BEING_OPTIONS.items()}
        if not isinstance(value, dict):
            raise TypeError("state_weights must map race names to state weight maps")
        normalized: dict[str, dict[str, int]] = {}
        for raw_race, raw_states in value.items():
            race = str(raw_race).strip().lower().replace(" ", "_").replace("-", "_")
            if race not in expected:
                raise ValueError(f"Unknown race '{raw_race}' in state_weights; valid races: {sorted(expected)}")
            if not isinstance(raw_states, dict):
                raise TypeError(f"state_weights['{race}'] must map state names to integer weights")
            states: dict[str, int] = {}
            for raw_state, raw_weight in raw_states.items():
                state = str(raw_state).strip().lower().replace(" ", "_").replace("-", "_")
                if state not in expected[race]:
                    raise ValueError(
                        f"Unknown state '{raw_state}' for race '{race}'; valid states: {sorted(expected[race])}"
                    )
                if isinstance(raw_weight, bool) or not isinstance(raw_weight, int) or raw_weight < 0:
                    raise ValueError(
                        f"state_weights['{race}']['{state}'] must be a non-negative integer, got {raw_weight!r}"
                    )
                states[state] = raw_weight
            if missing := expected[race] - states.keys():
                raise ValueError(f"state_weights['{race}'] is missing states: {sorted(missing)}")
            if sum(states.values()) <= 0:
                raise ValueError(f"state_weights['{race}'] must have a positive total weight")
            normalized[race] = states
        if missing := expected.keys() - normalized.keys():
            raise ValueError(f"state_weights is missing races: {sorted(missing)}")
        return normalized

    def get_race_weights(self) -> dict[str, int]:
        """Get a validated copy of the race weights (keys = RaceOption values)."""
        return dict(self.race_weights)

    def get_state_weights(self, race: str) -> dict[str, int]:
        return dict(self.state_weights.get(race, {}))

    elder_age_years: int = Field(
        default=70, ge=50, le=90, description="Adults whose birth date is at least this many years ago are elders"
    )
    # Rarity buys longevity, not a slower childhood: youth thresholds never read this.
    elder_age_rarity_multipliers: dict[RarityEnum, float] = Field(
        default={RarityEnum.COMMON: 1.0, RarityEnum.RARE: 1.4, RarityEnum.LEGENDARY: 2.0}
    )

    def elder_age_years_for(self, rarity: RarityEnum) -> int:
        """Elder age for this rarity (common 70, rare 98, legendary 140)."""
        return round(self.elder_age_years * self.elder_age_rarity_multipliers.get(rarity, 1.0))


class VaultStartConfig(BaseSettings):
    """Vault start tuning (env prefix VAULT_START_); boosted: bool remains the only start toggle.

    Vault seeding reads rarity chances here; radio recruitment keeps RadioConfig.rare_chance_by_tier.
    """

    model_config = SettingsConfigDict(
        env_prefix="VAULT_START_", env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )

    initial_resource_pct: float = Field(
        default=0.5, ge=0.0, le=1.0, description="Initial power/food/water as a share of max capacity"
    )
    initial_stimpaks: int = Field(default=5, ge=0, description="Initial stimpaks (capped by medical capacity)")
    initial_radaways: int = Field(default=5, ge=0, description="Initial radaways (capped by medical capacity)")
    standard_rare_chance: float = Field(default=0.04, ge=0.0, le=1.0, description="RARE roll chance, standard seeding")
    boosted_rare_chance: float = Field(default=0.12, ge=0.0, le=1.0, description="RARE roll chance, boosted seeding")
    boosted_initial_caps: int = Field(
        default=15_000, ge=0, lt=1_000_000, description="Boosted starting caps, enough for Arena tier 3 and a reserve"
    )


class DangerProfileConfig(BaseModel):
    """One danger row: the reference party that calibrates the budget."""

    min_party: int = Field(ge=1, le=3)
    ref_level: int = Field(ge=1)


class DispatchConfig(BaseSettings):
    """Expedition dispatch tuning for clearable map points."""

    model_config = SettingsConfigDict(env_prefix="EXPLORATION_DISPATCH_")

    max_party_size: int = Field(default=3, ge=1, description="Max dwellers per dispatch")
    escalation_cap: int = Field(default=3, ge=0, description="Max difficulty/reward escalation tiers")
    reward_per_tier: float = Field(default=0.35, ge=0.0, description="Reward multiplier added per escalation tier")
    base_travel_hours: int = Field(default=1, ge=0, description="Base travel time for a dispatch, in whole hours")
    travel_hours_per_unit: float = Field(default=0.1, ge=0.0, description="Travel hours added per distance unit")

    # Deterministic combat (issue 772): threat = difficulty * power_per_difficulty, victory when the party's total
    # combat power meets it; damage = difficulty * damage_per_difficulty, raised up to 2x by the power shortfall ratio
    # (derived, no extra knob). `combat.base_raider_power` (=10) is deliberately NOT reused: it is calibrated for in-
    # vault incident waves fought by multiple defenders, and would be far too harsh for a 1-3 dweller dispatch.
    power_per_difficulty: float = Field(default=3.0, ge=0.0, description="Threat power per difficulty level")
    damage_per_difficulty: float = Field(default=1.0, ge=0.0, description="Damage per difficulty level")
    # Tier at/above which a member reduced to 0 health dies instead of being clamped at 1 (below it, dispatch losses
    # are non-lethal).
    lethal_tier: int = Field(default=2, ge=0, description="Tier at which dispatch damage can kill")
    complete_mult: float = Field(default=1.3, gt=1.0, description="CLEAN threshold over the reference budget")
    quest_mishap_chance: float = Field(
        default=0.05, ge=0.0, le=1.0, description="Baseline chance any quest party comes home empty-handed"
    )
    band_damage_pct: dict[str, float] = Field(
        default_factory=lambda: {"clean": 0.0, "costly": 0.25, "repelled": 0.40},
        description="Per-band damage as a fraction of each member's max HP",
    )
    danger_profiles: dict[int, DangerProfileConfig] = Field(
        default_factory=lambda: {
            1: DangerProfileConfig(min_party=1, ref_level=1),
            2: DangerProfileConfig(min_party=1, ref_level=3),
            3: DangerProfileConfig(min_party=2, ref_level=5),
            4: DangerProfileConfig(min_party=2, ref_level=7),
            5: DangerProfileConfig(min_party=3, ref_level=9),
        },
        description="Danger profiles keyed by effective difficulty (1-5)",
    )
    quest_danger_profiles: dict[int, DangerProfileConfig] = Field(
        default_factory=lambda: {
            1: DangerProfileConfig(min_party=1, ref_level=5),
            2: DangerProfileConfig(min_party=1, ref_level=15),
            3: DangerProfileConfig(min_party=2, ref_level=20),
            4: DangerProfileConfig(min_party=2, ref_level=30),
            5: DangerProfileConfig(min_party=3, ref_level=40),
        },
        description="Quest-scale profiles for a catalog danger rating (1-5); map profiles top out at level 9",
    )

    @field_validator("band_damage_pct")
    @classmethod
    def _validate_band_damage(cls, value: dict[str, float]) -> dict[str, float]:
        if set(value) != {"clean", "costly", "repelled"}:
            raise ValueError("band_damage_pct must define exactly clean, costly and repelled")
        if value["clean"] != 0:
            raise ValueError("clean band damage must be 0")
        if value["costly"] <= 0 or value["repelled"] <= 0:
            raise ValueError("costly and repelled band damage must be positive")
        if any(fraction > 1 for fraction in value.values()):
            raise ValueError("band damage is a fraction of max HP, at most 1")
        return value

    @field_validator("danger_profiles", "quest_danger_profiles")
    @classmethod
    def _validate_danger_profiles(cls, value: dict[int, DangerProfileConfig]) -> dict[int, DangerProfileConfig]:
        if set(value) != {1, 2, 3, 4, 5}:
            raise ValueError("danger_profiles must define exactly 1..5")
        return value


class ShoppingConfig(BaseSettings):
    """Shopping-trip tuning: the safe, XP-free material faucet at settlements (issue 1493).

    No hold phase and no combat: a party departs, arrives, comes home with a shipment. Pacing is
    the per-settlement cooldown, not a hold, because arrival is positional and a longer run would
    resolve at the target anyway. A shopping party is capped by ``exploration.dispatch.max_party_size``
    like any other dispatch — one roster rule, not two.
    """

    model_config = SettingsConfigDict(env_prefix="EXPLORATION_SHOPPING_")

    caps_cost_settlement: int = Field(default=150, ge=0, description="Fee to trade with a settlement")
    caps_cost_city: int = Field(default=300, ge=0, description="Fee to trade with a city")
    # A city hauls the same shipment for twice the fee, so it earns that with a shorter cooldown: the
    # tier decides how often you may trade, never how much a trip pays (that would break the guardrail).
    revisit_hours_settlement: int = Field(default=24, ge=1, description="Cooldown after a settlement trip")
    revisit_hours_city: int = Field(default=12, ge=1, description="Cooldown after a city trip")
    chem_buyback_value: int = Field(
        default=25,
        ge=0,
        description=(
            "Caps paid per chem the vault cannot store and no returning dweller can carry. Half the 50-cap "
            "shelf price: the wastes buy back what you cannot keep, so a purchased cart never simply vanishes."
        ),
    )


class CaravanConfig(BaseSettings):
    """The visiting caravan: the Canterbury traders' circuit through the vault's own road.

    The schedule is derived, never stored: arrival follows from the period index and a per-vault
    offset, so the page can always name the next caravan without a scheduler. ``rotation_hours`` and
    ``stock_max_rarity`` stay here because the same merchants rotate past settlements on the way.
    """

    model_config = SettingsConfigDict(env_prefix="CARAVAN_")

    arrival_period_hours: int = Field(default=8, ge=1, description="The circuit's period per vault")
    stay_hours: int = Field(default=4, ge=1, description="How long the trader is in town each period")
    stock_size: int = Field(default=4, ge=1, description="Distinct SKUs offered per visit")
    stock_max_rarity: str = Field(default="rare", description="Highest rarity a gear merchant stocks")
    price_multiplier: float = Field(default=1.25, ge=0, description="Shop price = catalog value x this")
    rotation_hours: int = Field(default=6, ge=1, description="How long one merchant stays at a place")

    @model_validator(mode="after")
    def _validate_stay(self) -> CaravanConfig:
        """The trader must leave before the next period starts: the arrival offset needs slack."""
        if self.stay_hours >= self.arrival_period_hours:
            raise ValueError("stay_hours must be shorter than arrival_period_hours")
        return self


class ExplorationConfig(BaseSettings):
    """Wasteland exploration configuration."""

    model_config = SettingsConfigDict(env_prefix="EXPLORATION_")

    event_interval_seconds: int = Field(default=600, description="10 minutes between events", ge=0)
    first_event_delay_seconds: int = Field(default=300, description="5 minutes until first event", ge=0)

    # Event type weights (relative probability)
    event_weight_combat: int = Field(default=35, ge=0)
    event_weight_loot: int = Field(default=35, ge=0)
    event_weight_danger: int = Field(default=20, ge=0)
    event_weight_rest: int = Field(default=10, ge=0)

    # Discovery event (location discovery, independent flat roll)
    event_discovery_chance: float = Field(
        default=0.10, ge=0.0, le=1.0, description="10% chance per event of discovering a location"
    )
    fallen_encounter_chance: float = Field(
        default=0.10,
        ge=0.0,
        le=1.0,
        description="Chance a roam fight meets another player's fallen dweller instead of the rolled enemy",
    )

    luck_multiplier_min: float = Field(default=0.5, description="Luck 1 = 0.5x", ge=0.0)
    luck_multiplier_max: float = Field(default=2.0, description="Luck 10 = 2.0x", ge=0.0)

    perception_bonus_min: float = Field(default=0.5, description="Perception 1 = 50% find chance", ge=0.0, le=1.0)
    perception_bonus_max: float = Field(default=0.95, description="Perception 10 = 95% find chance", ge=0.0, le=1.0)

    endurance_stamina_bonus: float = Field(default=0.5, description="Max 50% more events with high endurance", ge=0.0)

    combat_success_base: float = Field(default=0.3, description="30% base success chance", ge=0.0, le=1.0)
    combat_success_max: float = Field(default=0.9, description="90% max success chance", ge=0.0, le=1.0)
    combat_stat_multiplier: float = Field(default=0.06, description="6% per combined combat stat point", ge=0.0)
    combat_weapon_damage_multiplier: float = Field(
        default=0.25, description="Combat power added per point of equipped weapon average damage", ge=0.0
    )

    rarity_common_base: float = Field(default=70.0, ge=0.0)
    rarity_rare_base: float = Field(default=25.0, ge=0.0)
    rarity_legendary_base: float = Field(default=5.0, ge=0.0)

    loot_type_junk: float = Field(default=60.0, ge=0.0)
    loot_type_weapon: float = Field(default=25.0, ge=0.0)
    loot_type_outfit: float = Field(default=15.0, ge=0.0)

    caps_base_min: int = Field(default=10, ge=0)
    caps_base_max: int = Field(default=30, ge=0)
    caps_perception_multiplier: int = Field(default=2, ge=0)
    caps_luck_multiplier: int = Field(default=3, ge=0)
    road_tolls: tuple[int, int, int] = Field(
        default=(5, 10, 20), description="Caps a road tollbooth asks, by tier (country road, highway, highway junction)"
    )
    toll_answer_minutes: int = Field(
        default=30,
        description="Minutes a player has to answer a tollbooth stop before the run detours on its own",
        ge=1,
    )

    rest_health_min: int = Field(default=3, ge=0)
    rest_health_max: int = Field(default=8, ge=0)

    # Rarity priority for storage overflow handling (higher = more valuable)
    rarity_priority_legendary: int = Field(default=3, description="Priority for legendary items", ge=0)
    rarity_priority_rare: int = Field(default=2, description="Priority for rare items", ge=0)
    rarity_priority_common: int = Field(default=1, description="Priority for common items", ge=0)

    junk_value_common: int = Field(default=2, description="Value of common junk", ge=0)
    junk_value_rare: int = Field(default=50, description="Value of rare junk", ge=0)
    junk_value_legendary: int = Field(default=200, description="Value of legendary junk", ge=0)

    # Dispatch (clearable map points)
    dispatch: DispatchConfig = Field(default_factory=DispatchConfig)

    # Shopping trips (settlements and cities)
    shopping: ShoppingConfig = Field(default_factory=ShoppingConfig)

    same_rarity_junk_probability: float = Field(
        default=0.4, description="Probability of getting same rarity junk when scrapping", ge=0.0, le=1.0
    )
    different_rarity_junk_probability: float = Field(
        default=0.6, description="Probability of getting different rarity junk when scrapping", ge=0.0, le=1.0
    )

    def get_rarity_priority(self, rarity_str: str) -> int:
        """Get priority value for a rarity level."""
        priority_map = {
            "legendary": self.rarity_priority_legendary,
            "rare": self.rarity_priority_rare,
            "common": self.rarity_priority_common,
        }
        return priority_map.get(rarity_str.lower(), 0)

    def get_junk_value(self, rarity_str: str) -> int:
        """Get junk value for a rarity level."""
        value_map = {
            "legendary": self.junk_value_legendary,
            "rare": self.junk_value_rare,
            "common": self.junk_value_common,
        }
        return value_map.get(rarity_str.lower(), self.junk_value_common)


class CraftingConfig(BaseSettings):
    """Workshop crafting costs and the order queue."""

    junk_recipe_by_rarity: dict[str, dict[str, NonNegativeStrictInt]] = Field(
        default_factory=lambda: {
            "common": {"common": 3},
            "rare": {"common": 3, "rare": 3},
            "legendary": {"common": 3, "rare": 3, "legendary": 3},
        },
        description="Junk materials per crafted rarity, keyed by the material's own rarity",
    )
    caps_cost_by_rarity: dict[str, NonNegativeStrictInt] = Field(
        default_factory=lambda: {"common": 0, "rare": 100, "legendary": 500},
        description="Bottle caps required, keyed by the crafted item's rarity",
    )
    order_seconds_by_rarity: dict[str, NonNegativeStrictInt] = Field(
        default_factory=lambda: {"common": 3600, "rare": 21600, "legendary": 86400},
        description="Base workshop order duration in seconds (1h / 6h / 24h), keyed by rarity",
    )
    craft_speed_per_stat: float = Field(
        default=0.05,
        ge=0.0,
        description="Duration reduction per point of the item's stat among the workshop's dwellers",
    )
    min_order_fraction: float = Field(
        default=0.25, gt=0.0, le=1.0, description="Fastest an order can get, as a fraction of its base duration"
    )
    unlock_scrap_count_by_rarity: dict[str, NonNegativeStrictInt] = Field(
        default_factory=lambda: {"legendary": 1},
        description=(
            "Scraps of the exact item needed to learn its recipe, keyed by rarity; absent = unlocked. "
            "Rare recipes are known by default; legendary recipes are learned by scrapping the exact item."
        ),
    )

    @field_validator("caps_cost_by_rarity", "order_seconds_by_rarity", mode="before")
    @classmethod
    def validate_cost_maps(cls, v: dict[str, int]) -> dict[str, int]:
        """Require every rarity and non-negative costs; caps_cost falls back to the common entry,
        so a map without it raises KeyError on lookup.
        """
        normalized = {str(key).lower(): cost for key, cost in v.items()}
        required = {rarity.value for rarity in RarityEnum}
        if missing := required - normalized.keys():
            raise ValueError(f"Crafting cost map is missing rarities: {sorted(missing)}")
        return normalized

    @field_validator("unlock_scrap_count_by_rarity", mode="before")
    @classmethod
    def validate_unlock_counts(cls, v: dict[str, int]) -> dict[str, int]:
        return {str(key).lower(): count for key, count in v.items()}

    def scrap_unlock_count(self, rarity: str) -> int:
        """Scraps of this rarity needed to learn its recipe; 0 means already unlocked."""
        return self.unlock_scrap_count_by_rarity.get(rarity.lower(), 0)

    @field_validator("junk_recipe_by_rarity", mode="before")
    @classmethod
    def validate_junk_recipe(cls, v: dict[str, dict[str, int]]) -> dict[str, dict[str, int]]:
        """Require a material breakdown for every craftable rarity; missing rarities KeyError on
        lookup and negative counts would consume the wrong junk.
        """
        required = {rarity.value for rarity in RarityEnum}
        normalized: dict[str, dict[str, int]] = {}
        for item_rarity, materials in v.items():
            if not isinstance(materials, dict):
                raise TypeError("Crafting junk recipes must map material rarities to counts")
            counts = {str(material).lower(): count for material, count in materials.items()}
            if unknown := set(counts) - required:
                raise ValueError(f"Unknown material rarities: {sorted(unknown)}")
            normalized[str(item_rarity).lower()] = counts
        if missing := required - normalized.keys():
            raise ValueError(f"Crafting junk recipe is missing rarities: {sorted(missing)}")
        return normalized

    def junk_recipe(self, rarity: str) -> dict[str, int]:
        """Material breakdown for an item of this rarity, keyed by material rarity."""
        return self.junk_recipe_by_rarity.get(rarity.lower(), self.junk_recipe_by_rarity["common"])

    def junk_cost(self, rarity: str) -> int:
        """Total junk materials needed to craft an item of this rarity."""
        return sum(self.junk_recipe(rarity).values())

    def caps_cost(self, rarity: str) -> int:
        """Bottle caps needed to craft an item of this rarity."""
        return self.caps_cost_by_rarity.get(rarity.lower(), self.caps_cost_by_rarity["common"])

    def order_seconds(self, rarity: str) -> int:
        """Base workshop duration for an item of this rarity, before worker speed-up."""
        return self.order_seconds_by_rarity.get(rarity.lower(), self.order_seconds_by_rarity["common"])


class FeatureConfig(BaseSettings):
    """Feature flags for mechanics that ship dark until they are play-tested."""

    model_config = SettingsConfigDict(env_prefix="FEATURE_")
    quest_dungeons: bool = False

    race_mechanics: bool = Field(
        default=True,
        description=(
            "Racial stat modifiers and racial radiation resistance. Off restores the pre-flag behaviour; "
            "ghoul radiation immunity predates the flag and survives it."
        ),
    )
    state_progression: bool = Field(
        default=False,
        description=(
            "Dweller state-of-being progression along the race ladders. Ships dark until the exposure "
            "and promotion surfaces are play-tested; nothing reads it yet."
        ),
    )
    faction_mechanics: bool = Field(
        default=False,
        description=(
            "Faction perks: weapon damage, production, incident response and faction radiation resistance. "
            "Ships dark until the world is deep enough for factions to mean something; faction identity "
            "(choice, filters, dossier) is deliberately not gated by it."
        ),
    )
    world_events: bool = Field(
        default=False,
        description=(
            "Server-wide co-op world events: shared progress, rewards and claims. Ships dark until the "
            "endpoints and UI are play-tested; existing event rows are unaffected by the flag."
        ),
    )
    vault_diplomacy: bool = Field(
        default=False,
        description=(
            "Envoy Terminal: per-pair relations, hails and structured filings between vaults. Ships dark "
            "until the hail-only slice is play-tested; the diplomacy knobs stay live without it."
        ),
    )
    road_tollbooths: bool = Field(
        default=False,
        description=(
            "Raider tollbooths on roads: found booths show on the atlas and in route previews, and a routed "
            "explorer stops at one for the player to pay, fight or detour. Ships dark until play-tested."
        ),
    )
    collectibles: bool = Field(
        default=False,
        description=(
            "Bobblehead collectibles: site-bound SPECIAL finds that give the finder a permanent bonus. "
            "Off keeps the catalog and claims inert until the playtest; existing rows are unaffected."
        ),
    )
    emergent_sites: bool = Field(
        default=True,
        description=(
            "Treat an ungrouped emergent PLACE (from a bio or discovery) as the default clearable "
            "'Wasteland Site' archetype so it can be dispatched. Off keeps such places narrative-only."
        ),
    )
    dweller_room_seeking: bool = Field(
        default=False,
        description=(
            "Unhappy idle/resting dwellers autonomously move toward company each tick. Ships dark until "
            "the first playtest wave; the tuning knobs stay live without it."
        ),
    )
    quest_duration_by_party: bool = Field(
        default=False,
        description=(
            "Party strength picks the point inside a catalog quest duration range (combat quests only; "
            "non-combat categories use the midpoint). Off resolves every range to its midpoint. Owner: Elder.Evil."
        ),
    )
    seeking_happiness_threshold: int = Field(
        default=40, ge=0, le=100, description="Dwellers at or below this happiness seek company"
    )
    seeking_cooldown_ticks: int = Field(
        default=10, ge=0, description="Ticks a dweller waits after a seeking move before seeking again"
    )
    seeking_max_moves_per_tick: int = Field(
        default=5, ge=1, description="Most seeking moves a single vault tick performs"
    )


class ExitConfig(BaseSettings):
    """Rules for a dweller who asks to leave the vault."""

    model_config = SettingsConfigDict(env_prefix="EXIT_")

    despair_happiness: int = Field(
        default=15, ge=0, le=100, description="Happiness at or below which a dweller starts asking to leave"
    )
    min_population: int = Field(
        default=2, ge=1, description="The vault will not grant an exit that drops it below this many dwellers"
    )
    max_exit_requests_per_day: int = Field(default=1, ge=1, description="Most exit requests the vault raises per day")
    vault_refusal_happiness_penalty: int = Field(
        default=10,
        ge=0,
        le=100,
        description="Happiness every living dweller loses when the vault refuses an exit request",
    )
    despair_grace_hours: int = Field(
        default=6, ge=0, description="Hours a dweller must stay in despair before they will ask to leave"
    )


class CombatZoneConfig(BaseSettings):
    """Shared live PvP Combat Zone. Ships dark until the frontend lands (M3+)."""

    model_config = SettingsConfigDict(env_prefix="COMBAT_ZONE_")

    enabled: bool = Field(default=False, description="Global Combat Zone master switch")
    tick_seconds: int = Field(default=2, ge=1, description="Match actor cadence; one micro-round per tick")
    travel_seconds: int = Field(default=60, ge=0, description="Outbound and inbound travel time")
    entry_fee_caps: int = Field(default=100, ge=0, description="Fixed caps escrowed by each sent party")
    disconnect_grace_seconds: int = Field(
        default=10, ge=1, description="Silence after which a party is treated as DEFENSIVE"
    )
    retreat_forfeit_seconds: int = Field(default=6, ge=1, description="RETREAT stands this long before forfeiting")
    match_max_seconds: int = Field(default=120, ge=1, description="Hard cap; higher HP wins, tie is a draw")
    return_health_pct: int = Field(
        default=25, ge=1, le=100, description="Both contenders return at least this share of max HP"
    )
    auto_match_power_tolerance: float = Field(
        default=0.20, ge=0, le=1, description="Relative combat-power band auto-pairing accepts"
    )


class VaultSlotConfig(BaseSettings):
    """Shared atlas slot grid: how many vaults can be placed and the grid width."""

    model_config = SettingsConfigDict(env_prefix="VAULT_SLOT_")

    count: int = Field(default=100, description="Total vault slots on the shared atlas", ge=1)
    columns: int = Field(default=10, description="Slot grid columns (rows are derived)", ge=1)


class AtlasConfig(BaseSettings):
    """Which generated world the game reads (docs/features/WORLD_GENERATION_V2.md)."""

    model_config = SettingsConfigDict(env_prefix="ATLAS_")

    world_version: int = Field(
        default=1,
        description="Active world generator version. Raise it only after `fo-cli backfill build-world --version N` built that world.",
        ge=1,
        le=2,
    )


class DiplomacyConfig(BaseSettings):
    """Envoy Terminal filings and treaties: every balance number is an env var.

    Deliberately not a feature flag — ``features.vault_diplomacy`` is the dark ship switch;
    these knobs outlive it and get tuned forever.
    """

    model_config = SettingsConfigDict(env_prefix="DIPLOMACY_")

    trade_gate: Literal["standoff", "accord", "compact"] = Field(
        default="standoff", description="Status that unlocks cross-vault purchases; a literal, not an enum"
    )
    hail_radius: float = Field(
        default=2.0, ge=0.0, description="Map units a dweller must have visited near a slot to hail it"
    )
    discovery_radius: float = Field(
        default=12.0,
        ge=0.0,
        description=(
            "Map units within which a place a dweller visited marks a vault as found; roughly one "
            "atlas cell, so exploring next door reveals the neighbour"
        ),
    )
    filing_ttl_hours: int = Field(default=48, ge=1, description="Hours a filing waits for an answer")
    refusal_lock_hours: int = Field(default=24, ge=0, description="Hours a refused filing kind stays locked")
    repropose_hours: int = Field(default=72, ge=1, description="Hours before a refused filing is free to propose again")
    ceasefire_days: int = Field(default=7, ge=1, description="Ceasefire length before it lapses to standoff")
    war_upkeep_per_level: int = Field(
        default=40, ge=0, description="Daily caps drained per belligerent per vault level"
    )
    footing_penalty_pct: int = Field(default=10, ge=0, le=100, description="Income penalty per refused ceasefire")
    fatigue_start_days: int = Field(default=7, ge=1, description="War day on which a ceasefire filing becomes free")
    fatigue_ramp_days: int = Field(default=7, ge=1, description="Days between war-upkeep ramp steps")
    arbitration_day: int = Field(default=21, ge=1, description="War day the broker files a ceasefire offer")
    accord_upkeep: int = Field(default=25, ge=0, description="Daily caps a standing ACCORD costs")
    compact_upkeep: int = Field(default=75, ge=0, description="Daily caps a standing COMPACT costs")
    unjust_war_multiplier: int = Field(default=3, ge=1, description="Declaration surcharge with no live grievance")
    stake_pct: int = Field(default=1, ge=0, le=100, description="Share of caps each side escrows in a stake duel")
    stake_min: int = Field(default=100, ge=0, description="Stake duel escrow floor in caps")
    stake_max: int = Field(default=2000, ge=1, description="Stake duel escrow ceiling in caps")
    raid_duration_minutes: int = Field(default=30, ge=1, description="Minutes a raid party is away")
    raid_party_max: int = Field(default=3, ge=1, le=3, description="Maximum raiders in one party")
    raid_fallback_guard_max: int = Field(
        default=3, ge=1, le=3, description="Defenders drawn from the first occupied room when the door is empty"
    )
    raid_loot_pct: int = Field(default=10, ge=0, le=100, description="Share of the defender's caps quoted as loot")
    raid_loot_min: int = Field(default=100, ge=0, description="Loot quote floor when the defender holds caps")
    raid_loot_max: int = Field(default=500, ge=0, description="Loot quote ceiling")
    raid_item_name: str = Field(default="Scrap Metal", min_length=3, max_length=80, description="Junk granted on a win")
    raid_shield_hours: int = Field(
        default=6, ge=0, description="Hours a raided vault is immune to further incoming raids"
    )
    raid_cooldown_hours: int = Field(default=2, ge=0, description="Hours one vault must wait between launches")
    raid_power_gap_pct: int = Field(
        default=90,
        ge=0,
        le=100,
        description="Reject a target whose guard is this much weaker than the raiders; a smaller gap scales loot down",
    )
    raid_new_vault_hours: int = Field(
        default=24, ge=0, description="Hours a vault is immune to raids after creation; 0 disables"
    )
    raid_min_dwellers: int = Field(default=10, ge=0, description="Living dwellers a raid target must have")


class StorageConfig(BaseSettings):
    """Online-only hourly weapon maintenance, enabled by default."""

    model_config = SettingsConfigDict(env_prefix="STORAGE_")
    maintenance_enabled: bool = True
    trial_interval_seconds: int = Field(default=3600, gt=0)
    end_for_full_protection: float = Field(default=20, gt=0)
    chance_at_extreme: float = Field(default=0.02, ge=0, le=1)
    deadband: float = Field(default=0.02, ge=0, lt=1)
    allow_upgrade: bool = True
    allow_rarity_upgrade: bool = True
    trials_require_online: bool = True
    notify_cooldown_hours: float = Field(default=24, gt=0)


class ContainerRarityWeights(BaseModel):
    """Rarity weights for one sealed container."""

    common: float = Field(default=70.0, ge=0.0)
    rare: float = Field(default=25.0, ge=0.0)
    legendary: float = Field(default=5.0, ge=0.0)

    @model_validator(mode="after")
    def _require_positive_total(self) -> "ContainerRarityWeights":
        if self.common + self.rare + self.legendary <= 0:
            raise ValueError("Container rarity weights must have a positive total")
        return self


class ContainerConfig(BaseSettings):
    """Sealed-container rarity weights, one entry per container."""

    model_config = SettingsConfigDict(env_prefix="CONTAINER_", env_nested_delimiter="__")

    lunchbox: ContainerRarityWeights = Field(
        default_factory=lambda: ContainerRarityWeights(common=70.0, rare=20.0, legendary=10.0)
    )
    pet_carrier: ContainerRarityWeights = Field(default_factory=ContainerRarityWeights)


class RushConfig(BaseSettings):
    """Room Rush risk, payout, and outcome tuning."""

    model_config = SettingsConfigDict(env_prefix="RUSH_")

    base_fail: float = Field(default=40.0, ge=0.0, le=100.0)
    stat_weight: float = Field(default=1.5, ge=0.0)
    min_fail: float = Field(default=10.0, ge=0.0, le=100.0)
    stack_penalty: float = Field(default=10.0, ge=0.0)
    max_stacks: int = Field(default=6, ge=0, le=6)
    stack_decay_seconds: int = Field(default=600, ge=1)
    payout_seconds: int = Field(default=300, ge=1)
    incident_start_delay_seconds: float = Field(default=5.0, ge=0, description="Grace for the rush failure animation")
    xp_per_worker: int = Field(default=25, ge=0)
    happiness_delta: int = Field(default=10, ge=0, le=100)
    caps_luck_chance_per_point: float = Field(default=0.05, ge=0.0)
    caps_luck_chance_cap: float = Field(default=0.50, ge=0.0, le=1.0)
    caps_tiers: list[tuple[float, int, int]] = Field(
        default_factory=lambda: [(0.01, 200, 6), (0.05, 100, 4), (0.20, 20, 3), (1.0, 5, 1)]
    )
    incident_min_population: dict[str, int] = Field(
        default_factory=lambda: {
            "fire": 1,
            "radroach": 8,
            "mole_rat": 30,
            "radscorpion": 50,
        }
    )
    difficulty_per_tier: int = Field(default=1, ge=0)
    difficulty_per_segment: int = Field(default=1, ge=0)


class NukaRushConfig(BaseSettings):
    """Nuka-Cola rush: spend stored bottles to bring a quest party home now."""

    model_config = SettingsConfigDict(env_prefix="NUKA_RUSH_")

    enabled: bool = Field(default=True, description="Master switch for buying quest time with Nuka-Cola")
    minutes_per_bottle: int = Field(default=20, ge=1, description="Quest minutes one bottle buys")
    min_bottles: int = Field(default=1, ge=1, description="Floor price of any rush")
    max_bottles: int = Field(default=4, ge=1, description="Ceiling price of any rush")
    max_duration_minutes: int = Field(
        default=240,
        ge=1,
        description="Longest quest window a rush may finish; longer quests must run their course",
    )

    @model_validator(mode="after")
    def _require_ordered_price_band(self) -> "NukaRushConfig":
        if self.max_bottles < self.min_bottles:
            raise ValueError("NUKA_RUSH_MAX_BOTTLES must be at least NUKA_RUSH_MIN_BOTTLES")
        return self


class ChatConfig(BaseSettings):
    """Conversation continuity, summary and memory bounds."""

    history_messages: int = 12
    history_token_budget: int = 1500
    summary_max_chars: int = 900
    memory_max_per_dweller: int = 20
    memory_prompt_limit: int = 12
    awareness_max_lines: int = 8


class GameConfig(BaseSettings):
    """Master game configuration."""

    model_config = SettingsConfigDict(env_prefix="GAME_", env_file=".env", env_file_encoding="utf-8", extra="ignore")

    game_loop: GameLoopConfig = Field(default_factory=GameLoopConfig)
    incident: IncidentConfig = Field(default_factory=IncidentConfig)
    vault_event: VaultEventConfig = Field(default_factory=VaultEventConfig)
    combat: CombatConfig = Field(default_factory=CombatConfig)
    health: HealthConfig = Field(default_factory=HealthConfig)
    happiness: HappinessConfig = Field(default_factory=HappinessConfig)
    training: TrainingConfig = Field(default_factory=TrainingConfig)
    barbershop: BarbershopConfig = Field(default_factory=BarbershopConfig)
    resource: ResourceConfig = Field(default_factory=ResourceConfig)
    relationship: RelationshipConfig = Field(default_factory=RelationshipConfig)
    breeding: BreedingConfig = Field(default_factory=BreedingConfig)
    leveling: LevelingConfig = Field(default_factory=LevelingConfig)
    radio: RadioConfig = Field(default_factory=RadioConfig)
    death: DeathConfig = Field(default_factory=DeathConfig)
    dweller: DwellerConfig = Field(default_factory=DwellerConfig)
    bio: BioConfig = Field(default_factory=BioConfig)
    exploration: ExplorationConfig = Field(default_factory=ExplorationConfig)
    caravan: CaravanConfig = Field(default_factory=CaravanConfig)
    vault_start: VaultStartConfig = Field(default_factory=VaultStartConfig)
    crafting: CraftingConfig = Field(default_factory=CraftingConfig)
    exit_request: ExitConfig = Field(default_factory=ExitConfig)
    features: FeatureConfig = Field(default_factory=FeatureConfig)
    vault_slots: VaultSlotConfig = Field(default_factory=VaultSlotConfig)
    atlas: AtlasConfig = Field(default_factory=AtlasConfig)
    diplomacy: DiplomacyConfig = Field(default_factory=DiplomacyConfig)
    combat_zone: CombatZoneConfig = Field(default_factory=CombatZoneConfig)
    storage: StorageConfig = Field(default_factory=StorageConfig)
    container: ContainerConfig = Field(default_factory=ContainerConfig)
    rush: RushConfig = Field(default_factory=RushConfig)
    nuka_rush: NukaRushConfig = Field(default_factory=NukaRushConfig)
    chat: ChatConfig = Field(default_factory=ChatConfig)


game_config = GameConfig()

logger.info("Game configuration loaded successfully")
logger.info(f"Game loop tick interval: {game_config.game_loop.tick_interval}s")
logger.info(f"Incident spawn tiers: {game_config.incident.room_rate_tiers} (rooms to per-hour)")
logger.info(f"Training base duration: {game_config.training.base_duration_seconds}s")
logger.info(f"Resource low threshold: {game_config.resource.low_threshold:.0%}")
logger.info(f"Max dweller level: {game_config.leveling.max_level}")
