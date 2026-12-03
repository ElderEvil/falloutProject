"""Tension tiers read from a relationship's stored affinity.

No enum and no table: the bands are data, and the tier is derived on read, so a
balance change moves a number here instead of a migration plus an enum snapshot
(the ``DISCOMFORT_EFFECTS`` shape in ``app/options/races.py`` is the model).
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class TensionTier:
    """One affinity band a pair can fall into, named for the UI."""

    key: str
    label: str
    min_affinity: int
    leave_at: int


#: Mild to severe: each tier owns the affinity from its ``min_affinity`` up to the
#: next tier's edge, and the pair leaves it once affinity reaches ``leave_at``
#: (hysteresis, so a pair does not oscillate on the boundary).
TENSION_TIERS: tuple[TensionTier, ...] = (
    TensionTier(key="friction", label="Friction", min_affinity=-24, leave_at=0),
    TensionTier(key="rivalry", label="Rivalry", min_affinity=-59, leave_at=-15),
    TensionTier(key="feud", label="Feud", min_affinity=-100, leave_at=-50),
)


def tier_for(affinity: int) -> TensionTier | None:
    """The tier containing ``affinity``; ``None`` at or above zero (no tension)."""
    if affinity >= 0:
        return None
    return next((tier for tier in TENSION_TIERS if tier.min_affinity <= affinity), None)


def next_tier_at(tier: TensionTier | None) -> int | None:
    """Affinity at which the pair drops into the next worse tier; ``None`` for Feud."""
    if tier is None or tier.key == TENSION_TIERS[-1].key:
        return None
    return tier.min_affinity - 1


def leave_at_for(affinity: int) -> int | None:
    """Affinity the pair must reach to leave its current tier; ``None`` when untensioned."""
    tier = tier_for(affinity)
    return tier.leave_at if tier is not None else None
