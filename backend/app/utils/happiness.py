"""Contentment targets: the happiness a dweller settles at, and the parts that build it."""

from __future__ import annotations

from dataclasses import dataclass
from math import floor

from app.core.game_config import game_config
from app.utils.radio_happiness import saturating_happiness_bonus

# The tick persists happiness clamped to this floor, so a target below it would be unreachable.
HAPPINESS_FLOOR = 10.0
HAPPINESS_CEILING = 100.0


def clamp_happiness(value: float) -> float:
    """Persisted happiness bounds, shared by every write path so none lands below the tick's floor."""
    return max(HAPPINESS_FLOOR, min(HAPPINESS_CEILING, value))


def split_happiness(value: float) -> tuple[int, float]:
    """Split a clamped value into the stored int and the sub-point remainder.

    Happiness is an int while a tick's drift is a fraction of the gap to its target (0.05 by
    default), so a dweller five points short gains 0.25 and truncates it every tick: it sits
    below a positive target forever. The caller stores both parts and adds the remainder back
    on the next tick. A value already on a bound carries nothing, since it has no headroom.
    """
    clamped = clamp_happiness(value)
    if clamped <= HAPPINESS_FLOOR or clamped >= HAPPINESS_CEILING:
        return int(clamped), 0.0
    whole = floor(clamped)
    return whole, clamped - whole


RESOURCE_OK = "ok"
RESOURCE_LOW = "low"
RESOURCE_CRITICAL = "critical"


def resource_state_from_ratios(power_ratio: float, food_ratio: float, water_ratio: float) -> str:
    """The shortage rung a vault sits on, from its stock ratios.

    One definition for both readers: the happiness phase resolves it once per tick, and the resource
    window re-resolves it per slice so a vault that refills mid-window drifts toward the target that
    actually applies by then.
    """
    ratios = (power_ratio, food_ratio, water_ratio)
    if min(ratios) < game_config.happiness.critical_resource_threshold:
        return RESOURCE_CRITICAL
    if min(ratios) < game_config.resource.low_threshold:
        return RESOURCE_LOW
    return RESOURCE_OK


@dataclass(frozen=True)
class DwellerSituation:
    """Everything a contentment target cares about, resolved once by the caller."""

    working: bool
    healthy: bool
    idle: bool
    training: bool
    in_living_quarters: bool
    working_the_booth: bool
    partner_in_room: bool
    irradiated: bool
    in_combat: bool
    resource_state: str
    incident_count: int
    # Effective per-minute broadcast rate; 0 when the studio is silent or the dweller is outside the vault.
    radio_happiness_rate: float = 0.0
    # A staffed studio in happiness mode reaches this dweller; grants the target lift even if the rate is capped to 0.
    radio_on_air: bool = False
    has_happiness_pet: bool = False
    discomfort_rank: int = 0
    rival_count: int = 0
    # The shift from the Overseer's standing order; 0 without one and outside the vault.
    order_contentment: float = 0.0


def drift_share(ticks: float) -> float:
    """Share of the gap to the target closed over ``ticks`` 60-second ticks.

    Compounded per tick rather than linear, so a long offline window converges on the target instead of
    overshooting past it, and the result stays inside 0..1 for any tick count.
    """
    return 1.0 - (1.0 - game_config.happiness.target_drift) ** max(0.0, ticks)


def drift_toward_target(happiness: float, target: float, ticks: float) -> float:
    """Happiness after ``ticks`` 60-second ticks of drift, bounded as the tick persists it.

    The offline resource window projects with this, so a slice prices the happiness the live happiness
    phase would have written before it.
    """
    return clamp_happiness(target + (happiness - target) * (1.0 - drift_share(ticks)))


def advance_happiness(happiness: float, target: float, ticks: float, *, radio_rate: float = 0.0) -> float:
    """Happiness after ``ticks`` of drift plus the radio broadcast's saturating top-up.

    The broadcast tops up after drift, only below the floor, and is capped so the radio alone can never
    lift a dweller past the floor. With a broadcast the two compose one minute at a time (plus any fractional
    tail), so a catch-up over many minutes matches the same minutes applied one by one; without one, drift
    keeps its closed form. Live ticks and the offline resource window both call this.
    """
    if radio_rate <= 0.0 or ticks <= 0.0:
        return drift_toward_target(happiness, target, ticks)
    floor = game_config.radio.happiness_floor
    whole = int(ticks)
    steps = [1.0] * whole + ([ticks - whole] if ticks > whole else [])
    for step in steps:
        drifted = drift_toward_target(happiness, target, step)
        if drifted < floor:
            drifted = clamp_happiness(
                drifted + min(saturating_happiness_bonus(radio_rate, happiness) * step, floor - drifted)
            )
        if abs(drifted - happiness) < 1e-9:
            break  # settled: every later minute would leave it unchanged
        happiness = drifted
    return happiness


HAPPINESS_OUTPUT_FLOOR = 0.5
HAPPINESS_OUTPUT_CEILING = 1.5
HAPPINESS_NEUTRAL = 50.0


def production_efficiency(happiness: float) -> float:
    """Worker output multiplier for a dweller's happiness.

    Neutral at ``HAPPINESS_NEUTRAL`` — the value a dweller starts at — so a middling vault produces exactly what
    the balance waves calibrated, then ±0.5% per point of deviation, clamped so grief can never stop the vault and
    delight cannot run the economy away.
    """
    efficiency = 1.0 + game_config.resource.happiness_output_per_point * (happiness - HAPPINESS_NEUTRAL)
    return min(HAPPINESS_OUTPUT_CEILING, max(HAPPINESS_OUTPUT_FLOOR, efficiency))


def contentment_target(situation: DwellerSituation) -> tuple[float, dict[str, float]]:
    """The happiness this dweller drifts toward, plus the named parts that build it.

    Parts are contributions to the target, not per-tick rates: the design table *is* the target, so a
    player can read an equilibrium straight off the modifiers panel.
    """
    cfg = game_config.happiness
    parts: dict[str, float] = {"Base": cfg.target_base}
    if situation.working:
        parts["Working"] = cfg.target_working
        if situation.healthy:
            parts["Healthy"] = cfg.target_healthy
    if situation.training:
        parts["Training"] = cfg.target_training
    if situation.in_living_quarters:
        parts["Living quarters"] = cfg.target_living_quarters
    if situation.working_the_booth:
        parts["Radio booth"] = cfg.target_radio_room
    # The broadcast lifts everyone in the vault once, however many studios are on air; the saturating
    # top-up in advance_happiness is extra help for dwellers below the floor.
    if situation.radio_on_air:
        parts["Radio broadcast"] = cfg.target_radio_broadcast
    if situation.partner_in_room:
        parts["Partner"] = cfg.target_partner
    if situation.resource_state == RESOURCE_CRITICAL:
        parts["Critical shortage"] = cfg.target_critical_resources
    elif situation.resource_state == RESOURCE_LOW:
        parts["Resource shortage"] = cfg.target_low_resources
    else:
        parts["Resources"] = cfg.target_high_resources
    if situation.incident_count:
        parts["Incidents"] = cfg.target_incident * situation.incident_count
    if situation.idle:
        parts["Idle"] = cfg.target_idle
    if situation.irradiated:
        parts["Radiation"] = cfg.target_irradiated
    if situation.in_combat:
        parts["Combat"] = cfg.target_combat
    if situation.has_happiness_pet:
        parts["Pet"] = cfg.target_pet
    if situation.order_contentment:
        parts["Overseer's order"] = situation.order_contentment
    if situation.discomfort_rank:
        # Severity gradient: mild costs one step, moderate two, strong three.
        parts["Coworker discomfort"] = cfg.target_discomfort_step * situation.discomfort_rank
    rivals = min(situation.rival_count, cfg.target_rival_max)
    if rivals:
        parts["Rivals"] = cfg.target_rival * rivals
    total = sum(parts.values())
    target = max(HAPPINESS_FLOOR, min(HAPPINESS_CEILING, total))
    if target != total:
        # Name the clamp so the parts still explain the reported target.
        parts["Floor" if target == HAPPINESS_FLOOR else "Ceiling"] = target - total
    return target, parts
