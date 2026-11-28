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


def upkeep_per_day(status: VaultRelationStatus, *, level: int) -> int:
    """Caps a standby pair costs its payer each whole day; WAR is priced by vault level."""
    diplomacy = game_config.diplomacy
    if status == VaultRelationStatus.ACCORD:
        return diplomacy.accord_upkeep
    if status == VaultRelationStatus.COMPACT:
        return diplomacy.compact_upkeep
    if status == VaultRelationStatus.WAR:
        return diplomacy.war_upkeep_per_level * max(1, level)
    return 0


def pays_upkeep(status: VaultRelationStatus) -> bool:
    """Only a standing treaty or a war has a daily price."""
    return status in _UPKEEP_STATUSES
