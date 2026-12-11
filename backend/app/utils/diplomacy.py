"""Pure diplomacy rules: the trade-gate ranks and the daily upkeep price."""

from app.core.enums import VaultRelationStatus
from app.core.game_config import game_config

#: Ladder rank, not the wire order: CONTACT and CEASEFIRE both sit below ACCORD.
_STATUS_RANK: dict[VaultRelationStatus, int] = {
    VaultRelationStatus.UNMET: 0,
    VaultRelationStatus.CONTACT: 1,
    VaultRelationStatus.CEASEFIRE: 1,
    VaultRelationStatus.ACCORD: 2,
    VaultRelationStatus.COMPACT: 3,
}

#: The ``diplomacy.trade_gate`` literal each gate admits; ``standoff`` admits any pair at peace.
_GATE_RANK: dict[str, int] = {"standoff": 0, "accord": 2, "compact": 3}

_UPKEEP_STATUSES = frozenset({VaultRelationStatus.ACCORD, VaultRelationStatus.COMPACT, VaultRelationStatus.WAR})


def trade_locked(status: VaultRelationStatus, gate: str) -> bool:
    """True when a purchase from a pair in this status is refused; WAR is locked at every gate."""
    if status == VaultRelationStatus.WAR:
        return True
    return _STATUS_RANK[status] < _GATE_RANK[gate]


#: Standing bands, matching the meter's ladder: (floor, percent the daily bill moves by).
_STANDING_UPKEEP_BANDS: tuple[tuple[int, int], ...] = (
    (80, -40),
    (60, -25),
    (25, -10),
    (-24, 0),
    (-59, 15),
    (-80, 30),
)


def standing_upkeep_pct(standing: int) -> int:
    """Percent a pair's standing adds to, or takes off, a standby treaty's daily bill.

    Goodwill is the one thing standing buys: the same accord costs a fraction of the caps
    between two vaults that have kept their word, and a surcharge between two that have not.
    """
    for floor, percent in _STANDING_UPKEEP_BANDS:
        if standing >= floor:
            return percent
    return 50


def upkeep_per_day(
    status: VaultRelationStatus, *, level: int, war_days: int = 0, standing: int = 0
) -> int:
    """Caps a standby pair costs its payer each whole day; WAR is priced by vault level and age.

    The war ramp is the fatigue clock's other half: every ``fatigue_ramp_days`` of war adds
    another base increment, so a stalemate gets dearer the longer it stays undecided. War is
    priced by that clock alone; goodwill discounts only the treaties a pair chose to keep.
    """
    diplomacy = game_config.diplomacy
    if status == VaultRelationStatus.ACCORD:
        base = diplomacy.accord_upkeep
    elif status == VaultRelationStatus.COMPACT:
        base = diplomacy.compact_upkeep
    elif status == VaultRelationStatus.WAR:
        war_base = diplomacy.war_upkeep_per_level * max(1, level)
        return war_base * (1 + max(0, war_days) // diplomacy.fatigue_ramp_days)
    else:
        return 0
    return max(0, round(base * (100 + standing_upkeep_pct(standing)) / 100))


def war_upkeep_for_days(base_per_day: int, *, war_days_start: int, days: int) -> int:
    """Bill an interval day by day at the ramp rate that applied on each day.

    Charging the whole interval at today's rate would retroactively raise earlier days and make
    a vault's balance depend on how often it happened to be settled.
    """
    ramp = game_config.diplomacy.fatigue_ramp_days
    start = max(0, war_days_start)
    return sum(base_per_day * (1 + (start + offset) // ramp) for offset in range(days))


def war_fatigued(war_days: int | None) -> bool:
    """True once a war has run long enough that a ceasefire is no longer a climbdown."""
    return war_days is not None and war_days >= game_config.diplomacy.fatigue_start_days


def pays_upkeep(status: VaultRelationStatus) -> bool:
    """Only a standing treaty or a war has a daily price."""
    return status in _UPKEEP_STATUSES
