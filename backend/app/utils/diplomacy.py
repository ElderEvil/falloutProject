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


def upkeep_per_day(status: VaultRelationStatus, *, level: int, war_days: int = 0) -> int:
    """Caps a standby pair costs its payer each whole day; WAR is priced by vault level and age.

    The war ramp is the fatigue clock's other half: every ``fatigue_ramp_days`` of war adds
    another base increment, so a stalemate gets dearer the longer it stays undecided.
    """
    diplomacy = game_config.diplomacy
    if status == VaultRelationStatus.ACCORD:
        return diplomacy.accord_upkeep
    if status == VaultRelationStatus.COMPACT:
        return diplomacy.compact_upkeep
    if status == VaultRelationStatus.WAR:
        base = diplomacy.war_upkeep_per_level * max(1, level)
        return base * (1 + max(0, war_days) // diplomacy.fatigue_ramp_days)
    return 0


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
