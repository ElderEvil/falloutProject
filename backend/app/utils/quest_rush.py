"""Nuka-Cola quest rush pricing: bottles buy the minutes a party still has to serve.

Prices the live leg only — the expedition while the party is away, the trip home
once it is travelling — so a rushed return never charges for work already done.
"""

import math
from datetime import datetime, timedelta

from app.core.game_config import NukaRushConfig


def _ceil_minutes(delta: timedelta) -> int:
    """Whole minutes a wait rounds up to; a target already reached is 0."""
    return max(0, math.ceil(delta.total_seconds() / 60))


def remaining_rush_minutes(
    *,
    now: datetime,
    started_at: datetime | None,
    duration_minutes: int | None,
    return_completes_at: datetime | None,
) -> int:
    """Minutes still to buy: the return leg when travelling, else the questing leg."""
    if return_completes_at is not None:
        return _ceil_minutes(return_completes_at - now)
    if started_at is None or not duration_minutes:
        return 0
    return _ceil_minutes(started_at + timedelta(minutes=duration_minutes) - now)


def rush_price_bottles(remaining_minutes: int, config: NukaRushConfig) -> int:
    """Bottles for a rush: one per started ``minutes_per_bottle`` of wait, clamped to the band.

    The floor means an already-due party still costs ``min_bottles``; the ceiling
    caps what a long quest can charge, so past ``max_bottles * minutes_per_bottle``
    extra minutes are free.
    """
    if remaining_minutes <= 0:
        return config.min_bottles
    per_bottle = math.ceil(remaining_minutes / config.minutes_per_bottle)
    return max(config.min_bottles, min(config.max_bottles, per_bottle))
