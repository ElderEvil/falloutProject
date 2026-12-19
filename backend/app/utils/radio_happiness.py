"""Saturating radio happiness broadcast: studio rates and the per-dweller top-up curve."""

from __future__ import annotations

from collections.abc import Sequence

from app.core.game_config import game_config


def room_happiness_rate(*, tier: int, crew: int, capacity: int, avg_charisma: float) -> float:
    """One staffed studio's per-minute top-up rate at zero happiness.

    ``capacity`` comes from the room footprint; a sub-slot room (capacity 0) counts as fully crewed.
    """
    cfg = game_config.radio
    crew_ratio = 1.0 if capacity <= 0 else min(1.0, crew / capacity)
    quality = max(
        cfg.happiness_charisma_quality_min,
        min(
            cfg.happiness_charisma_quality_max,
            1.0 + cfg.happiness_charisma_multiplier * (avg_charisma - cfg.happiness_charisma_neutral),
        ),
    )
    return cfg.happiness_base * cfg.get_tier_multiplier(tier) * crew_ratio * quality


def stacked_happiness_rate(rates: Sequence[float]) -> float:
    """Vault rate: strongest studio full, each next one ``happiness_room_stack_factor`` of the previous share."""
    cfg = game_config.radio
    total = 0.0
    share = 1.0
    for rate in sorted(rates, reverse=True):
        total += rate * share
        share *= cfg.happiness_room_stack_factor
    return min(cfg.happiness_cap, total)


def saturating_happiness_bonus(rate: float, happiness: float) -> float:
    """Per-minute top-up for a dweller: full rate at zero happiness, linear fade, zero at or above the floor."""
    if rate <= 0.0:
        return 0.0
    floor = game_config.radio.happiness_floor
    return rate * max(0.0, min(1.0, (floor - happiness) / floor))


def radio_happiness_top_up(rate: float, happiness: float, ticks: float = 1.0) -> float:
    """Total top-up over ``ticks`` 60-second ticks, never lifting happiness past the floor."""
    if rate <= 0.0 or ticks <= 0.0:
        return 0.0
    floor = game_config.radio.happiness_floor
    headroom = max(0.0, floor - happiness)
    if headroom <= 0.0:
        return 0.0
    return min(saturating_happiness_bonus(rate, happiness) * ticks, headroom)
