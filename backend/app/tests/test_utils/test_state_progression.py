"""State progression scaffolding: ladder steps, tuning data and typed accessors."""

from types import SimpleNamespace

import pytest

from app.core.enums import GhoulFeralnessEnum, RaceEnum, SuperMutantMutationEnum
from app.options.races import STATE_OF_BEING_VALUES, bump_progression, progression_of
from app.options.state_progression import LADDERS, STATE_PROGRESSION, next_state
from app.services.dweller_ai_service import dweller_ai


def test_next_state_walks_a_ladder_to_a_terminal_none() -> None:
    assert [
        next_state(RaceEnum.GHOUL, "sane"),
        next_state(RaceEnum.GHOUL, "wild"),
        next_state(RaceEnum.GHOUL, "feral"),
    ] == ["wild", "feral", None]
    assert [
        next_state(RaceEnum.SUPER_MUTANT, "mild"),
        next_state(RaceEnum.SUPER_MUTANT, "average"),
        next_state(RaceEnum.SUPER_MUTANT, "behemoth"),
    ] == ["average", "behemoth", None]


def test_next_state_matches_case_insensitively() -> None:
    assert next_state(RaceEnum("GHOUL"), "SANE") == "wild"


@pytest.mark.parametrize(
    ("race", "current"),
    [
        (RaceEnum.SYNTH, "gen_1"),
        (RaceEnum.HUMAN, None),
        (RaceEnum.GHOUL, "gen_1"),
        (RaceEnum.GHOUL, "unknown"),
        (None, "sane"),
        ("vault_ghoul", "sane"),
    ],
)
def test_next_state_returns_none_without_a_matching_rung(race: RaceEnum | None, current: str | None) -> None:
    assert next_state(race, current) is None


@pytest.mark.parametrize(
    ("race", "state_enum"),
    [(RaceEnum.GHOUL, GhoulFeralnessEnum), (RaceEnum.SUPER_MUTANT, SuperMutantMutationEnum)],
)
def test_ladder_matches_the_enum_declaration(race: RaceEnum, state_enum: type[GhoulFeralnessEnum]) -> None:
    assert LADDERS[race] == tuple(member.value for member in state_enum)
    assert set(LADDERS[race]) == set(STATE_OF_BEING_VALUES[race])


def test_no_ladder_exists_for_synths_or_humans() -> None:
    assert set(LADDERS) == {RaceEnum.GHOUL, RaceEnum.SUPER_MUTANT}


def test_tuning_has_one_magnitude_per_contract_event() -> None:
    assert set(STATE_PROGRESSION.event_magnitudes) == {
        "tainted_water",
        "wasteland_exposure",
        "incident_fallout",
        "radstorm",
        "despair",
        "isolation",
        "feral_company",
        "glowing_one",
        "age",
        "fev_exposure",
    }
    assert set(STATE_PROGRESSION.radiation_floor) == {RaceEnum.GHOUL}


@pytest.mark.parametrize(
    "visual_attributes",
    [None, {}, {"progression": True}, {"progression": -1}, {"progression": "3"}, {"progression": 2.5}],
)
def test_progression_of_reads_zero_for_missing_or_garbage(visual_attributes: object) -> None:
    assert progression_of(SimpleNamespace(visual_attributes=visual_attributes)) == 0


def test_progression_of_reads_a_real_int() -> None:
    assert progression_of(SimpleNamespace(visual_attributes={"progression": 4})) == 4
    assert progression_of(SimpleNamespace(visual_attributes="not a dict")) == 0


def test_bump_progression_accumulates() -> None:
    visual_attributes: dict = {}
    assert bump_progression(visual_attributes, 2) == 2
    assert bump_progression(visual_attributes, 3) == 5
    assert visual_attributes["progression"] == 5


def test_bump_progression_never_decreases() -> None:
    visual_attributes = {"progression": 5}
    assert bump_progression(visual_attributes, 0) == 5
    assert bump_progression(visual_attributes, -3) == 5
    assert visual_attributes["progression"] == 5


def test_bump_progression_starts_from_a_sane_current_when_stored_value_is_garbage() -> None:
    visual_attributes = {"progression": "9"}
    assert bump_progression(visual_attributes, 1) == 1
    assert visual_attributes["progression"] == 1
    assert bump_progression({"progression": -4}, 2) == 2


def test_radaway_never_lowers_progression() -> None:
    visual_attributes = {"state_of_being": "sane", "radiation": 80}
    assert bump_progression(visual_attributes, 3) == 3
    visual_attributes["radiation"] = 0  # RadAway lowers the reversible stock, not accumulated progress
    assert bump_progression(visual_attributes, 0) == 3
    assert visual_attributes["progression"] == 3


def test_progression_is_identity_only_for_photo_regeneration() -> None:
    assert (
        dweller_ai._has_substantial_visual_attributes({"race": "ghoul", "state_of_being": "sane", "progression": 3})
        is False
    )
