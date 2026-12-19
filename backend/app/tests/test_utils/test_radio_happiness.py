"""Saturating radio broadcast: studio rate, stacking and the per-dweller top-up curve."""

from __future__ import annotations

import pytest

from app.core.game_config import game_config
from app.utils.happiness import advance_happiness
from app.utils.radio_happiness import (
    room_happiness_rate,
    saturating_happiness_bonus,
    stacked_happiness_rate,
)


def test_curve_scales_linearly_below_the_floor_and_is_zero_at_or_above_it() -> None:
    floor = game_config.radio.happiness_floor
    rate = 1.2
    assert saturating_happiness_bonus(rate, 0.0) == pytest.approx(rate)
    assert saturating_happiness_bonus(rate, floor / 2) == pytest.approx(rate * 0.5)
    assert saturating_happiness_bonus(rate, floor) == 0.0
    assert saturating_happiness_bonus(rate, floor + 20) == 0.0


def test_higher_happiness_gains_less() -> None:
    bonuses = [saturating_happiness_bonus(1.2, happiness) for happiness in (20, 50, 69)]
    assert bonuses[0] > bonuses[1] > bonuses[2] > 0.0


def test_zero_rate_pays_nothing() -> None:
    assert saturating_happiness_bonus(0.0, 10) == 0.0
    assert stacked_happiness_rate([]) == 0.0


def test_stacking_halves_each_additional_studio_and_caps() -> None:
    cfg = game_config.radio
    # Geometric: strongest full, next 50% of the previous share, next 25%.
    assert stacked_happiness_rate([0.4, 1.0, 0.6]) == pytest.approx(
        min(1.5, 1.0 + 0.6 * cfg.happiness_room_stack_factor + 0.4 * cfg.happiness_room_stack_factor**2)
    )
    # Enough stacked studios never exceed the cap.
    assert stacked_happiness_rate([1.2] * 5) == pytest.approx(cfg.happiness_cap)


def test_room_rate_scales_with_tier_crew_ratio_and_charisma() -> None:
    cfg = game_config.radio
    base = room_happiness_rate(tier=1, crew=2, capacity=2, avg_charisma=5.0)
    assert base == pytest.approx(cfg.happiness_base)

    half_crew = room_happiness_rate(tier=1, crew=1, capacity=2, avg_charisma=5.0)
    assert half_crew == pytest.approx(cfg.happiness_base * 0.5)

    tier_three = room_happiness_rate(tier=3, crew=2, capacity=2, avg_charisma=5.0)
    assert tier_three == pytest.approx(cfg.happiness_base * cfg.tier_3_multiplier)

    charismatic = room_happiness_rate(tier=1, crew=2, capacity=2, avg_charisma=10.0)
    assert charismatic == pytest.approx(cfg.happiness_base * (1 + cfg.happiness_charisma_multiplier * 5))

    low_charisma = room_happiness_rate(tier=1, crew=2, capacity=2, avg_charisma=0.0)
    assert low_charisma == pytest.approx(cfg.happiness_base * cfg.happiness_charisma_quality_min)


def test_top_up_never_lifts_happiness_past_the_floor() -> None:
    floor = game_config.radio.happiness_floor
    # Drift alone settles at 20; however long the catch-up, the broadcast stops at the floor.
    assert advance_happiness(floor - 10, 20.0, 1000.0, radio_rate=1.5) <= floor
    assert advance_happiness(floor, floor, 10.0, radio_rate=1.5) == pytest.approx(floor)


def test_advance_happiness_adds_the_saturating_top_up_after_drift() -> None:
    floor = game_config.radio.happiness_floor
    # Target below the floor at 65, start at 60 with the capped broadcast rate: lifts, never past the floor.
    without_radio = advance_happiness(60.0, 65.0, 1.0)
    with_radio = advance_happiness(60.0, 65.0, 1.0, radio_rate=game_config.radio.happiness_cap)
    assert with_radio > without_radio
    assert with_radio < floor
    # At or above the floor, the broadcast adds nothing.
    assert advance_happiness(80.0, 65.0, 1.0, radio_rate=1.5) == pytest.approx(advance_happiness(80.0, 65.0, 1.0))


def test_simulator_never_tops_up_past_the_floor_once_drift_crossed_it() -> None:
    from app.cli.simulate_happiness import HappinessConfig, HappinessSimulator, VaultState
    from app.utils.happiness import advance_happiness

    simulator = HappinessSimulator(HappinessConfig(tick_interval=600, starting_dwellers=1, working_ratio=1.0))
    vault = VaultState(happiness=69.0)
    delta = simulator._calculate_target_delta(vault)

    roster = simulator._roster
    assert roster is not None
    from app.utils.happiness import contentment_target

    target = contentment_target(roster[0])[0]
    expected = advance_happiness(69.0, target, 10.0, radio_rate=roster[0].radio_happiness_rate) - 69.0
    assert delta == pytest.approx(expected)
