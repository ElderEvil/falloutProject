"""Archetype voice casting: one stable voice per dweller identity.

Race and condition share one instruction channel by design: the TTS provider
accepts a single free-text style prompt per request, so a dweller's archetype
identity and its active conditions are concatenated into ``instructions``
instead of competing for separate fields.
"""

from __future__ import annotations

import hashlib
from collections.abc import Iterable
from dataclasses import dataclass

TTS_MODEL = "google/gemini-3.8-flash-tts"
SPEED_MIN = 0.7
SPEED_MAX = 1.2

_HUMAN_ADULT_MALE = "Speak as a tired but steady vault security officer, calm and clipped."
_HUMAN_ADULT_FEMALE = (
    "Speak as a vault medic, a practical unhurried woman of about forty who has said this a hundred times."
)
_HUMAN_TEEN_MALE = "Speak as a teenage boy: cocky, fast, voice cracking once with nerves."
_HUMAN_TEEN_FEMALE = "Speak as a teenage girl: quick, defensive, trying to sound older than she is."
_HUMAN_CHILD_MALE = "Speak as a small child, nine years old: bright, piping, tugging at a sleeve for attention."
_HUMAN_CHILD_FEMALE = "Speak as a small child, seven or eight years old: high quick voice, eager, slightly breathless."
_HUMAN_ELDER_MALE = (
    "Speak as a very old man: thin reedy voice, gravelly, slow, audible breaths between phrases, warm but worn out."
)
_HUMAN_ELDER_FEMALE = "Speak as a very old woman: thin, dry, patient, audible breaths between phrases."
_GHOUL_ADULT_MALE = (
    "Speak as a ghoul whose throat is half ruined: wet gravelly rasp, breath catching, low and unhurried, "
    "faint contempt."
)
_GHOUL_ADULT_FEMALE = (
    "Speak as a female ghoul: raw damaged throat, husky rasp, tired and dryly amused, no air left in the voice."
)
_GHOUL_ELDER_MALE = (
    "Speak as an ancient ghoul: throat nearly gone, whisper-rasp, very slow, each word costing something."
)
_GHOUL_ELDER_FEMALE = "Speak as an ancient female ghoul: ruined whisper, dry, patient, almost gone."
_MUTANT_ADULT_MALE = (
    "Speak as a super mutant: enormous chest, slow simple words, short pauses between phrases, "
    "faint growl under everything, slurred consonants."
)
_MUTANT_ADULT_FEMALE = (
    "Speak as an enormous mutant woman: deep and heavy but clearly female, slow, patient, faint growl."
)
_MUTANT_ELDER_MALE = "Speak as an old super mutant: worn-down rumbling bass, long pauses, tired and blunt."
_SYNTH_MALE = (
    "Speak as a synthetic person: completely flat affect, even pace, no breath sounds, clipped and polite, "
    "faintly wrong in the vowels."
)
_SYNTH_FEMALE = (
    "Speak as a synthetic woman: perfectly even, no breath, no warmth, mild and precise, "
    "like a polite machine reading a form."
)
_SYNTH_CHILD = "Speak as a synthetic child: small, even, no breath, unnervingly calm."


@dataclass(frozen=True)
class VoiceCast:
    """One archetype's provider voice, speaking rate and style instruction."""

    voice: str
    speed: float
    identity: str


@dataclass(frozen=True)
class ResolvedVoice:
    """Everything one synthesis request needs: voice, rate, instruction and model."""

    voice: str
    speed: float
    instructions: str
    model: str


#: Keyed by the lowercase enum values (race, age_group, gender); every entry was tuned by ear.
VOICE_CAST: dict[tuple[str, str, str], VoiceCast] = {
    ("human", "adult", "male"): VoiceCast("Puck", 1.0, _HUMAN_ADULT_MALE),
    ("human", "adult", "female"): VoiceCast("Kore", 1.0, _HUMAN_ADULT_FEMALE),
    ("human", "teen", "male"): VoiceCast("Puck", 1.02, _HUMAN_TEEN_MALE),
    ("human", "teen", "female"): VoiceCast("Kore", 1.02, _HUMAN_TEEN_FEMALE),
    ("human", "child", "male"): VoiceCast("Leda", 1.05, _HUMAN_CHILD_MALE),
    ("human", "child", "female"): VoiceCast("Kore", 1.05, _HUMAN_CHILD_FEMALE),
    ("human", "elder", "male"): VoiceCast("Schedar", 0.88, _HUMAN_ELDER_MALE),
    ("human", "elder", "female"): VoiceCast("Schedar", 0.9, _HUMAN_ELDER_FEMALE),
    ("ghoul", "adult", "male"): VoiceCast("Fenrir", 1.0, _GHOUL_ADULT_MALE),
    ("ghoul", "adult", "female"): VoiceCast("Kore", 1.0, _GHOUL_ADULT_FEMALE),
    ("ghoul", "elder", "male"): VoiceCast("Fenrir", 0.92, _GHOUL_ELDER_MALE),
    ("ghoul", "elder", "female"): VoiceCast("Kore", 0.92, _GHOUL_ELDER_FEMALE),
    ("super_mutant", "adult", "male"): VoiceCast("Orus", 0.85, _MUTANT_ADULT_MALE),
    ("super_mutant", "adult", "female"): VoiceCast("Orus", 0.85, _MUTANT_ADULT_FEMALE),
    ("super_mutant", "elder", "male"): VoiceCast("Orus", 0.8, _MUTANT_ELDER_MALE),
    ("synth", "adult", "male"): VoiceCast("Iapetus", 1.0, _SYNTH_MALE),
    ("synth", "adult", "female"): VoiceCast("Leda", 1.0, _SYNTH_FEMALE),
    ("synth", "teen", "male"): VoiceCast("Iapetus", 1.0, _SYNTH_MALE),
    ("synth", "teen", "female"): VoiceCast("Leda", 1.0, _SYNTH_FEMALE),
    ("synth", "child", "male"): VoiceCast("Leda", 1.0, _SYNTH_CHILD),
    ("synth", "child", "female"): VoiceCast("Leda", 1.0, _SYNTH_CHILD),
    ("ghoul", "teen", "male"): VoiceCast("Fenrir", 1.0, _GHOUL_ADULT_MALE),
    ("ghoul", "teen", "female"): VoiceCast("Kore", 1.0, _GHOUL_ADULT_FEMALE),
    ("ghoul", "child", "male"): VoiceCast("Kore", 1.05, _GHOUL_ADULT_FEMALE),
    ("ghoul", "child", "female"): VoiceCast("Kore", 1.05, _GHOUL_ADULT_FEMALE),
    ("super_mutant", "teen", "male"): VoiceCast("Orus", 0.85, _MUTANT_ADULT_MALE),
    ("super_mutant", "teen", "female"): VoiceCast("Orus", 0.85, _MUTANT_ADULT_FEMALE),
}

#: Any archetype absent from the table speaks as an adult human male.
DEFAULT_CAST = VOICE_CAST["human", "adult", "male"]

#: Condition -> (instruction fragment, speed multiplier), in deterministic append order. Fragments are
#: formatted with the dweller's pronouns so a female, child or synth dweller is never called "he".
CONDITION_FRAGMENTS: dict[str, tuple[str, float]] = {
    "rad_sick": (
        "{subj} {be} badly irradiated: hoarse, breathless, dragging each word, faint rasp in {poss} throat.",
        0.95,
    ),
    "injured": (
        "{subj} {be} wounded: strained, shallow breaths, gritting through pain, voice breaking at the end.",
        0.95,
    ),
    "exhausted": ("{subj} {has} been awake for forty hours: flat, slow, slurring slightly, no energy.", 0.92),
}

#: Statuses that mean the dweller has been pushing without rest.
EXHAUSTED_STATUSES: frozenset[str] = frozenset({"fighting", "exploring", "questing", "raiding"})


def _text(value: object) -> str:
    """Normalize an enum or string to its lowercase value; unknown inputs become ''."""
    if isinstance(value, str):
        return value.lower()
    raw = getattr(value, "value", None)
    return raw.lower() if isinstance(raw, str) else ""


def _pronoun_slots(gender: object) -> dict[str, str]:
    """Pronoun and verb-agreement slots for condition fragments; unknown genders speak as 'they'."""
    match _text(gender):
        case "male":
            return {"subj": "he", "poss": "his", "be": "is", "has": "has"}
        case "female":
            return {"subj": "she", "poss": "her", "be": "is", "has": "has"}
        case _:
            return {"subj": "they", "poss": "their", "be": "are", "has": "have"}


def resolve_voice(
    race: str | None,
    age_group: str | None,
    gender: str | None,
    conditions: Iterable[str] = (),
) -> ResolvedVoice:
    """Resolve an archetype to a voice; an unknown archetype falls back instead of raising."""
    cast = VOICE_CAST.get((_text(race), _text(age_group), _text(gender)), DEFAULT_CAST)
    fragments = [cast.identity]
    slots = _pronoun_slots(gender)
    speed = cast.speed
    seen: set[str] = set()
    for condition in conditions:
        name = _text(condition)
        fragment = CONDITION_FRAGMENTS.get(name)
        if fragment is None or name in seen:
            continue
        seen.add(name)
        instruction, multiplier = fragment
        text = instruction.format(**slots)
        fragments.append(text[:1].upper() + text[1:])
        speed *= multiplier
    return ResolvedVoice(
        voice=cast.voice,
        speed=min(SPEED_MAX, max(SPEED_MIN, speed)),
        instructions=" ".join(fragments),
        model=TTS_MODEL,
    )


def conditions_for(*, health: int, max_health: int, radiation: int, status: str | None) -> list[str]:
    """Return the active condition names, always in injured/rad_sick/exhausted order."""
    conditions: list[str] = []
    if health < 0.4 * max_health:
        conditions.append("injured")
    if radiation >= 0.4 * max_health:
        conditions.append("rad_sick")
    if _text(status) in EXHAUSTED_STATUSES:
        conditions.append("exhausted")
    return conditions


def cast_cache_key(text: str, resolved: ResolvedVoice) -> str:
    """Cache filename covering every synthesis input, so a cast change cannot reuse old audio."""
    raw = f"{text}|{resolved.model}|{resolved.voice}|{resolved.speed:.2f}|{resolved.instructions}"
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    return f"pa/{digest[:16]}.wav"
