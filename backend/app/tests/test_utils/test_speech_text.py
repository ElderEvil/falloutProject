"""Spoken-text cleaning: every ``*...*`` stage direction is dropped, the prose survives verbatim."""

import pytest

from app.utils.speech_text import speech_text


@pytest.mark.parametrize(
    ("message", "spoken"),
    [
        (
            "*A shy, crackly huff escapes me, something like a laugh.* Favorite, huh? That's... nice to hear.",
            "Favorite, huh? That's... nice to hear.",
        ),
        (
            "Thanks for the meds. *A gentle, broken smile flickers through the scars.*",
            "Thanks for the meds.",
        ),
        (
            "I don't know. *She looks away and studies the floor.* Maybe later.",
            "I don't know. Maybe later.",
        ),
        ("*She freezes.* *Then laughs despite herself.* Fine.", "Fine."),
        (
            "*She pauses, looks at the cracked ceiling,\nand lets out a long breath.* Fine.",
            "Fine.",
        ),
        ("I don't know — *she shrugs, tired* maybe not.", "I don't know — maybe not."),
        ("Привет, *она улыбается* как дела?", "Привет, как дела?"),
    ],
)
def test_stage_directions_are_removed_and_prose_is_preserved(message: str, spoken: str) -> None:
    assert speech_text(message) == spoken


def test_message_without_markers_is_returned_unchanged() -> None:
    message = "Nothing to see here — move along, dweller."
    assert speech_text(message) == message


def test_message_that_is_only_a_beat_becomes_empty() -> None:
    assert speech_text("*A long, slow exhale.*") == ""
    assert speech_text("*She looks away,\nand says nothing else.*") == ""


def test_whitespace_from_removed_beats_is_collapsed() -> None:
    assert speech_text("  *beat*  Leading   and\ttrailing \n text  *beat*  ") == "Leading and trailing text"


def test_whitespace_only_is_not_speech() -> None:
    assert speech_text("   ") == ""
    assert speech_text("\t\n") == ""
    assert speech_text(" \n *beat* \n ") == ""


def test_cleaning_is_idempotent() -> None:
    message = "*A shy huff.* Favorite, huh? *She smiles.*"
    once = speech_text(message)
    assert speech_text(once) == once
