import pytest

from app.options.tensions import TENSION_TIERS, leave_at_for, next_tier_at, tier_for


@pytest.mark.parametrize(
    ("affinity", "key"),
    [
        (0, None),
        (-1, "friction"),
        (-24, "friction"),
        (-25, "rivalry"),
        (-59, "rivalry"),
        (-60, "feud"),
        (-100, "feud"),
    ],
)
def test_tier_boundaries(affinity: int, key: str | None) -> None:
    tier = tier_for(affinity)
    assert (tier.key if tier else None) == key


def test_tier_table_and_leave_thresholds() -> None:
    assert [(tier.key, tier.label, tier.min_affinity, tier.leave_at) for tier in TENSION_TIERS] == [
        ("friction", "Friction", -24, 0),
        ("rivalry", "Rivalry", -59, -15),
        ("feud", "Feud", -100, -50),
    ]
    assert leave_at_for(0) is None
    assert leave_at_for(-1) == 0
    assert leave_at_for(-25) == -15
    assert leave_at_for(-60) == -50


def test_next_tier_at_is_the_band_edge() -> None:
    friction, rivalry, feud = TENSION_TIERS
    assert next_tier_at(friction) == -25
    assert next_tier_at(rivalry) == -60
    assert next_tier_at(feud) is None
    assert next_tier_at(None) is None
    # The drop point is the affinity at which the next tier's band starts.
    assert tier_for(next_tier_at(friction) or 0) == rivalry
    assert tier_for(next_tier_at(rivalry) or 0) == feud
