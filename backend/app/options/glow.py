"""Ambient radiation and the ghoul glow payoff.

The single reader for the glow rule: production, storage and the ambient-radiation
tick ask this module instead of branching on room tier or race themselves. Pure
and session-free, so tick actors and API paths share the same rule.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.enums import SPECIALEnum
from app.core.game_config import game_config
from app.options.races import RaceEnum, race_of

if TYPE_CHECKING:
    from app.models.dweller import Dweller
    from app.models.room import Room


def ambient_rads_for_room(room: Room) -> int:
    """Rads per minute a post delivers to its workers; zero when the payoff is dark."""
    if not game_config.features.state_progression:
        return 0
    if room.ability is not SPECIALEnum.STRENGTH:
        return 0
    return game_config.glow.ambient_rads_by_tier.get(room.tier, 0)


def glow_production_pct(room: Room, dweller: Dweller) -> float:
    """Output bonus for a ghoul in an irradiating post, capped; other races get nothing.

    Immunity is not affinity: super mutants and synths are immune to radiation but
    deliberately earn no glow. Only a ghoul standing in an irradiating STRENGTH post
    benefits, and the per-rad rate caps at ``glow.pct_cap``.
    """
    rads = ambient_rads_for_room(room)
    if rads <= 0 or race_of(dweller) is not RaceEnum.GHOUL:
        return 0.0
    return min(game_config.glow.pct_cap, game_config.glow.pct_per_rad * rads)
