"""Archetype casting: table lookups, condition stacking, speed clamp and cache keys."""

import pytest

from app.utils.voice_cast import (
    CONDITION_FRAGMENTS,
    DEFAULT_CAST,
    SPEED_MAX,
    SPEED_MIN,
    TTS_MODEL,
    VOICE_CAST,
    ResolvedVoice,
    cast_cache_key,
    conditions_for,
    resolve_voice,
)


@pytest.mark.parametrize(
    ("race", "age_group", "gender", "voice", "speed"),
    [
        ("human", "adult", "male", "Puck", 1.0),
        ("human", "adult", "female", "Kore", 1.0),
        ("human", "elder", "male", "Schedar", 0.88),
        ("human", "child", "female", "Kore", 1.05),
        ("human", "child", "male", "Leda", 1.05),
        ("ghoul", "adult", "male", "Fenrir", 1.0),
        ("ghoul", "teen", "female", "Kore", 1.0),
        ("super_mutant", "adult", "female", "Orus", 0.85),
        ("super_mutant", "elder", "male", "Orus", 0.8),
        ("synth", "adult", "female", "Leda", 1.0),
        ("synth", "child", "male", "Leda", 1.0),
    ],
)
def test_resolver_matches_the_cast_table(race: str, age_group: str, gender: str, voice: str, speed: float) -> None:
    resolved = resolve_voice(race, age_group, gender)
    assert resolved.voice == voice
    assert resolved.speed == speed
    assert resolved.instructions == VOICE_CAST[race, age_group, gender].identity
    assert resolved.model == TTS_MODEL


def test_every_table_entry_resolves_to_itself() -> None:
    for key, cast in VOICE_CAST.items():
        resolved = resolve_voice(*key)
        assert (resolved.voice, resolved.speed, resolved.instructions) == (cast.voice, cast.speed, cast.identity)


@pytest.mark.parametrize(
    "key",
    [
        ("ghoul", "adult", None),
        ("vampire", "adult", "male"),
        (None, None, None),
        ("", "", ""),
    ],
)
def test_unknown_archetype_falls_back_instead_of_raising(key: tuple) -> None:
    assert resolve_voice(*key) == ResolvedVoice(
        voice=DEFAULT_CAST.voice,
        speed=DEFAULT_CAST.speed,
        instructions=DEFAULT_CAST.identity,
        model=TTS_MODEL,
    )


def test_human_child_entries_are_distinct_per_gender() -> None:
    male = resolve_voice("human", "child", "male")
    female = resolve_voice("human", "child", "female")
    assert (male.voice, female.voice) == ("Leda", "Kore")
    assert male.instructions != female.instructions
    assert (male.speed, female.speed) == (1.05, 1.05)


def test_conditions_append_to_the_identity_and_multiply_speed() -> None:
    base = resolve_voice("human", "adult", "male")
    injured = resolve_voice("human", "adult", "male", ["injured"])
    assert injured.instructions == (
        f"{base.instructions} He is wounded: strained, shallow breaths, gritting through pain, "
        "voice breaking at the end."
    )
    assert injured.speed == pytest.approx(base.speed * 0.95)
    assert injured.voice == base.voice


@pytest.mark.parametrize(
    ("gender", "subject", "possessive", "be", "have"),
    [
        ("female", "she", "her", "is", "has"),
        ("male", "he", "his", "is", "has"),
        ("synth", "they", "their", "are", "have"),
        (None, "they", "their", "are", "have"),
    ],
)
def test_condition_fragments_follow_the_dwellers_pronouns(
    gender: str | None, subject: str, possessive: str, be: str, have: str
) -> None:
    instructions = resolve_voice("human", "adult", gender, ["injured", "rad_sick", "exhausted"]).instructions.lower()
    assert f"{subject} {be} wounded" in instructions
    assert f"faint rasp in {possessive} throat" in instructions
    assert f"{subject} {have} been awake" in instructions


def test_repeated_condition_does_not_stack_twice() -> None:
    once = resolve_voice("human", "adult", "male", ["exhausted"])
    twice = resolve_voice("human", "adult", "male", ["exhausted", "exhausted"])
    assert twice == once


def test_unknown_condition_is_ignored() -> None:
    assert resolve_voice("human", "adult", "male", ["hungover"]) == resolve_voice("human", "adult", "male")


def test_stacked_conditions_clamp_to_the_provider_floor() -> None:
    resolved = resolve_voice("super_mutant", "elder", "male", ["injured", "rad_sick", "exhausted"])
    assert resolved.speed == SPEED_MIN
    # Unclamped product would be 0.8 * 0.95 * 0.95 * 0.92 = 0.664.
    assert SPEED_MIN > 0.8 * 0.95 * 0.95 * 0.92


def test_speed_clamps_to_the_provider_ceiling(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(CONDITION_FRAGMENTS, "shouting", ("He is shouting over an alarm.", 2.0))
    assert resolve_voice("human", "child", "male", ["shouting"]).speed == SPEED_MAX


def test_conditions_for_flags_injured_below_forty_percent() -> None:
    assert conditions_for(health=39, max_health=100, radiation=0, status=None) == ["injured"]
    assert conditions_for(health=40, max_health=100, radiation=0, status=None) == []


def test_conditions_for_flags_rad_sick_at_forty_percent() -> None:
    assert conditions_for(health=100, max_health=100, radiation=40, status=None) == ["rad_sick"]
    assert conditions_for(health=100, max_health=100, radiation=39, status=None) == []


@pytest.mark.parametrize("status", ["fighting", "exploring", "questing", "raiding"])
def test_conditions_for_flags_away_and_fighting_statuses(status: str) -> None:
    assert conditions_for(health=100, max_health=100, radiation=0, status=status) == ["exhausted"]


@pytest.mark.parametrize("status", ["idle", "working", "dead", None])
def test_conditions_for_ignores_calm_statuses(status: str | None) -> None:
    assert conditions_for(health=100, max_health=100, radiation=0, status=status) == []


def test_conditions_for_is_ordered_and_deterministic() -> None:
    first = conditions_for(health=10, max_health=100, radiation=60, status="raiding")
    second = conditions_for(health=10, max_health=100, radiation=60, status="raiding")
    assert first == second == ["injured", "rad_sick", "exhausted"]


def test_conditions_for_survives_a_negative_health_reading() -> None:
    # A saturating clamp can never leave a negative pool; guard against a bad read anyway.
    assert conditions_for(health=-1, max_health=100, radiation=0, status=None) == ["injured"]


def test_cache_key_is_stable_for_identical_inputs() -> None:
    resolved = resolve_voice("human", "adult", "female")
    key = cast_cache_key("Hello, dweller.", resolved)
    assert key == cast_cache_key("Hello, dweller.", resolve_voice("human", "adult", "female"))
    assert key.startswith("pa/")
    assert key.endswith(".wav")
    hex_part = key.removeprefix("pa/").removesuffix(".wav")
    assert len(hex_part) == 16
    assert int(hex_part, 16) >= 0


@pytest.mark.parametrize(
    "resolved",
    [
        ResolvedVoice(voice="Kore", speed=1.1, instructions="Speak.", model=TTS_MODEL),
        ResolvedVoice(voice="Kore", speed=1.0, instructions="Speak louder.", model=TTS_MODEL),
        ResolvedVoice(voice="Puck", speed=1.0, instructions="Speak.", model=TTS_MODEL),
        ResolvedVoice(voice="Kore", speed=1.0, instructions="Speak.", model="other/model"),
    ],
)
def test_cache_key_changes_with_any_synthesis_input(resolved: ResolvedVoice) -> None:
    baseline = ResolvedVoice(voice="Kore", speed=1.0, instructions="Speak.", model=TTS_MODEL)
    assert cast_cache_key("Hello.", resolved) != cast_cache_key("Hello.", baseline)


def test_cache_key_changes_with_text() -> None:
    resolved = resolve_voice("human", "adult", "male")
    assert cast_cache_key("One line", resolved) != cast_cache_key("Another line", resolved)
