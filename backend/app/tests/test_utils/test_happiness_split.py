"""The int/remainder split that keeps a sub-point drift from truncating away."""

import pytest

from app.utils.happiness import HAPPINESS_CEILING, HAPPINESS_FLOOR, split_happiness


def test_quarter_point_a_tick_reaches_the_next_point_on_the_fourth() -> None:
    value, remainder = 50, 0.0
    for _ in range(3):
        value, remainder = split_happiness(value + remainder + 0.25)
    assert (value, remainder) == (50, pytest.approx(0.75))

    value, remainder = split_happiness(value + remainder + 0.25)
    assert (value, remainder) == (51, 0.0)


def test_a_bound_carries_nothing() -> None:
    assert split_happiness(HAPPINESS_CEILING + 0.4) == (100, 0.0)
    assert split_happiness(HAPPINESS_FLOOR - 5) == (10, 0.0)
