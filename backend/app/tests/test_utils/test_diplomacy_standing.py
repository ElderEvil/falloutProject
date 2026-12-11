"""The ladder's one mechanical consequence: what a pair's standing does to the daily bill."""

from app.core.enums import VaultRelationStatus
from app.core.game_config import game_config
from app.utils.diplomacy import standing_upkeep_pct, upkeep_per_day


def test_the_ladder_bands_match_the_meter() -> None:
    """The bands are the ones the terminal draws: IDOLIZED ≥80 down to VILIFIED <-80."""
    assert standing_upkeep_pct(100) == -40
    assert standing_upkeep_pct(80) == -40
    assert standing_upkeep_pct(79) == -25
    assert standing_upkeep_pct(60) == -25
    assert standing_upkeep_pct(59) == -10
    assert standing_upkeep_pct(25) == -10
    assert standing_upkeep_pct(24) == 0
    assert standing_upkeep_pct(-24) == 0
    assert standing_upkeep_pct(-25) == 15
    assert standing_upkeep_pct(-59) == 15
    assert standing_upkeep_pct(-60) == 30
    assert standing_upkeep_pct(-80) == 30
    assert standing_upkeep_pct(-81) == 50


def test_goodwill_discounts_the_accord_and_hostility_surcharges_it() -> None:
    base = game_config.diplomacy.accord_upkeep

    assert upkeep_per_day(VaultRelationStatus.ACCORD, level=1, standing=90) == round(base * 0.6)
    assert upkeep_per_day(VaultRelationStatus.ACCORD, level=1, standing=70) == round(base * 0.75)
    assert upkeep_per_day(VaultRelationStatus.ACCORD, level=1, standing=30) == round(base * 0.9)
    assert upkeep_per_day(VaultRelationStatus.ACCORD, level=1, standing=0) == base
    assert upkeep_per_day(VaultRelationStatus.ACCORD, level=1, standing=-40) == round(base * 1.15)
    assert upkeep_per_day(VaultRelationStatus.ACCORD, level=1, standing=-90) == round(base * 1.5)


def test_war_is_priced_by_the_fatigue_clock_alone() -> None:
    """A war already carries the declaration's -25; stacking a standing surcharge would double-dip."""
    level_cost = game_config.diplomacy.war_upkeep_per_level * 2

    assert upkeep_per_day(VaultRelationStatus.WAR, level=2, standing=-95) == level_cost
    assert upkeep_per_day(VaultRelationStatus.WAR, level=2, standing=95) == level_cost


def test_a_pair_at_peace_pays_nothing_whatever_its_standing() -> None:
    for status in (VaultRelationStatus.UNMET, VaultRelationStatus.CONTACT, VaultRelationStatus.CEASEFIRE):
        assert upkeep_per_day(status, level=3, standing=-100) == 0
        assert upkeep_per_day(status, level=3, standing=100) == 0
