"""Petition catalog: the two rulings, their price, and one quote per tension tier.

A petition has no table and no enum — the worst eligible tension pair *is* the case,
derived on read (``app/options/tensions.py`` owns the bands).
"""

from dataclasses import dataclass
from typing import Literal

CASE_COOLDOWN_HOURS = 12
RECONCILE_CAPS = 50
RECONCILE_AFFINITY = 15

#: The Overseer is a capacity buff: an empty chair still lets one case through.
CASE_CAPACITY_BASE = 1
CASE_CAPACITY_WITH_OVERSEER = 2
OVERSEER_AUTHORITY_THRESHOLD = 8

#: Vault 70 holds an election this often once the Office stands.
ELECTION_TERM_HOURS = 24
#: A voter's score for a candidate: charisma times this, plus their affinity (-100..100).
ELECTION_CHARISMA_WEIGHT = 10
#: Added to the incumbent's score with every voter.
ELECTION_INCUMBENT_BONUS = 10

PetitionOptionKey = Literal["separate", "reconcile"]


@dataclass(frozen=True)
class PetitionOption:
    """One way the overseer can rule on an open case."""

    key: PetitionOptionKey
    label: str
    detail: str
    cost_caps: int


PETITION_OPTIONS: tuple[PetitionOption, ...] = (
    PetitionOption(
        key="separate",
        label="Separate them",
        detail="Pull the dweller out of the room. Free.",
        cost_caps=0,
    ),
    PetitionOption(
        key="reconcile",
        label="Reconcile",
        detail=f"Spend {RECONCILE_CAPS} caps to warm them to each other.",
        cost_caps=RECONCILE_CAPS,
    ),
)
OPTIONS_BY_KEY: dict[str, PetitionOption] = {option.key: option for option in PETITION_OPTIONS}

#: One line per tier; ``{name}`` is the requester's first name, so tests stay deterministic.
QUOTES: dict[str, str] = {
    "friction": "{name} is tired of sharing a room with them.",
    "rivalry": "{name} can't work beside them any longer.",
    "feud": "{name} refuses to stay in the same room as them.",
}
