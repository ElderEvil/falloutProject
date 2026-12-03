"""Tension bands read from a relationship's stored affinity.

No enum and no table: the bands are data, and the tier is derived on read, so a
balance change moves a number here instead of a migration plus an enum snapshot
(the ``DISCOMFORT_EFFECTS`` shape in ``app/options/races.py`` is the model).

The selector is stateless — a pure function of the current affinity — so the edges are
exact and a pair keeps no memory of the band it came from. True hysteresis would need the
tier stored on the row, which this wave deliberately does not pay for.
"""

from dataclasses import dataclass
from typing import Literal

#: The three band names, needed wherever a tier key crosses a schema boundary.
TensionTierKey = Literal["friction", "rivalry", "feud"]


@dataclass(frozen=True)
class TensionTier:
    """One affinity band a pair can fall into, named for the UI."""

    key: TensionTierKey
    label: str
    min_affinity: int


#: Mild to severe: each tier owns the affinity from its ``min_affinity`` up to the next
#: tier's edge, so a Feud pair that climbs back to -59 reads as a Rivalry again.
TENSION_TIERS: tuple[TensionTier, ...] = (
    TensionTier(key="friction", label="Friction", min_affinity=-24),
    TensionTier(key="rivalry", label="Rivalry", min_affinity=-59),
    TensionTier(key="feud", label="Feud", min_affinity=-100),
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
