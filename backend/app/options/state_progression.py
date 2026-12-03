"""State-of-being ladders and the state-progression tuning table.

The mechanic is specified in ``docs/features/DWELLER_STATE_PROGRESSION.md``.
This module holds data and pure helpers only: no I/O, no database, no service.
The numbers below are a **playtest baseline, not a specification**; the ghoul
radiation slice (events 1-3) reads them through ``app/utils/state_exposure.py``
behind ``game_config.features.state_progression``, and later slices own the rest.

Synths are absent on purpose: ``gen_1``/``gen_2``/``gen_3`` is a manufacture
number, not a mutation, so there is no ladder and no invented one.
"""

from dataclasses import dataclass, field

from app.core.enums import RaceEnum

#: Ordered race ladders: the state a dweller can be promoted *to* comes next.
#: Humans have no states, synths have no mechanic, so neither is a key here.
LADDERS: dict[RaceEnum, tuple[str, ...]] = {
    RaceEnum.GHOUL: ("sane", "wild", "feral"),
    RaceEnum.SUPER_MUTANT: ("mild", "average", "behemoth"),
}

#: Minimum dose, per race, below which the promotion roll is pinned to zero.
#: Ghouls are radiation-immune, so their stored radiation is always 0 and cannot
#: gate anything: the gate reads the dose the event exposed them to instead.
#: Only ghouls have a radiation channel; event 11 keeps super mutants out of it.
_DOSE_FLOORS: dict[RaceEnum, int] = {RaceEnum.GHOUL: 5}

#: Exposure magnitude per qualifying event, keyed by the contract's event name.
#: Events 1-3 do not read this table: they take the dose path
#: (``ghoul_dose_magnitude`` scaled by the dose), so these values are for the
#: periodic slices (despair, isolation, feral company, glowing one, FEV).
#: ``radstorm`` raises the roll probability for its window instead of adding one
#: exposure, so its magnitude is zero. ``fev_exposure`` is the rare shortcut.
_EVENT_MAGNITUDES: dict[str, float] = {
    "tainted_water": 1.0,
    "wasteland_exposure": 3.0,
    "incident_fallout": 3.0,
    "radstorm": 0.0,
    "despair": 3.0,
    "isolation": 1.0,
    "feral_company": 6.0,
    "glowing_one": 10.0,
    "age": 1.0,
    "fev_exposure": 10.0,
}


def next_state(race: RaceEnum | None, current: str | None) -> str | None:
    """Return the step after ``current`` on ``race``'s ladder.

    Args:
        race: The dweller's race; ``None`` and unknown values have no ladder.
        current: The stored state-of-being, matched case-insensitively.

    Returns:
        The next ladder value, or ``None`` at the top of the ladder, for an
        unknown value, and for any race without a ladder. Never raises.
    """
    if race is None or not isinstance(current, str):
        return None
    try:
        ladder = LADDERS.get(RaceEnum(race))
    except ValueError:
        return None
    if ladder is None:
        return None
    try:
        index = ladder.index(current.strip().lower())
    except ValueError:
        return None
    if index + 1 >= len(ladder):
        return None
    return ladder[index + 1]


@dataclass(frozen=True)
class StateProgressionTuning:
    """Tunables for exposure magnitudes and the promotion roll.

    Every number is a playtest baseline, not a specification. Promotion is
    deterministic in shape (one roll per qualifying event, at most one step),
    so these values only set pace.

    Events 1-3 (tainted water, wasteland exposure, incident fallout) use the
    dose path, not a fixed per-event magnitude: severity is the dose the
    dweller was exposed to before immunity, scaled against ``dose_reference``.
    """

    base_probability: float = 0.05
    slope: float = 0.01
    dose_floor: dict[RaceEnum, int] = field(default_factory=lambda: dict(_DOSE_FLOORS))
    dose_reference: int = 12
    ghoul_dose_magnitude: float = 3.0
    event_magnitudes: dict[str, float] = field(default_factory=lambda: dict(_EVENT_MAGNITUDES))
    despair_floor_days: int = 2
    isolation_affinity_floor: int = 20
    isolation_cadence_days: int = 3


#: Default tuning read by later slices; no production path reads it today.
STATE_PROGRESSION = StateProgressionTuning()
