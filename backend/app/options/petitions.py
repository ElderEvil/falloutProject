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

#: Vaults 99 and 66 vote at most this often; a voter scores a candidate as charisma * weight + affinity (+ bonus).
ELECTION_TERM_HOURS = 24
ELECTION_CHARISMA_WEIGHT = 10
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
        detail="One of them leaves the room and needs a new job.",
        cost_caps=0,
    ),
    PetitionOption(
        key="reconcile",
        label="Help them get along",
        detail="They stay together and get along better.",
        cost_caps=RECONCILE_CAPS,
    ),
)
OPTIONS_BY_KEY: dict[str, PetitionOption] = {option.key: option for option in PETITION_OPTIONS}

#: One line per tier; ``{name}`` made the complaint about ``{other}``.
QUOTES: dict[str, str] = {
    "friction": "{name} is tired of sharing a room with {other}.",
    "rivalry": "{name} can't work beside {other} any longer.",
    "feud": "{name} refuses to stay in the same room as {other}.",
}
