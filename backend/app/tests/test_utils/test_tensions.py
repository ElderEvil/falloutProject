import pytest

from app.options.tensions import TENSION_TIERS, next_tier_at, tier_for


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


def test_tier_table_is_mild_to_severe_without_gaps() -> None:
    assert [(tier.key, tier.label, tier.min_affinity) for tier in TENSION_TIERS] == [
        ("friction", "Friction", -24),
        ("rivalry", "Rivalry", -59),
        ("feud", "Feud", -100),
    ]
    # The bands tile the negative range with no gap and no overlap: each tier owns its
    # floor inclusive, and one point lower already belongs to the next tier.
    for index, tier in enumerate(TENSION_TIERS):
        at_edge = tier_for(tier.min_affinity)
        assert at_edge is not None
        assert at_edge.key == tier.key
        if index + 1 < len(TENSION_TIERS):
            below = tier_for(tier.min_affinity - 1)
            assert below is not None
            assert below.key == TENSION_TIERS[index + 1].key


def test_next_tier_at_is_the_band_edge() -> None:
    friction, rivalry, feud = TENSION_TIERS
    assert next_tier_at(friction) == -25
    assert next_tier_at(rivalry) == -60
    assert next_tier_at(feud) is None
    assert next_tier_at(None) is None
    # The drop point is the affinity at which the next tier's band starts.
    assert tier_for(next_tier_at(friction) or 0) == rivalry
    assert tier_for(next_tier_at(rivalry) or 0) == feud
