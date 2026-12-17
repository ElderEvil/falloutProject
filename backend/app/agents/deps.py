"""Dependency types for PydanticAI agents."""

from dataclasses import dataclass, field

from app.core.enums import FactionEnum, GenderEnum, RaceEnum


@dataclass
class BackstoryDeps:
    """Dependencies for backstory generation agent."""

    first_name: str
    gender: GenderEnum | None
    special_stats: str  # Formatted SPECIAL stats string
    location: str  # Origin location (Wasteland, Vault, etc.)


@dataclass
class ExtendBioDeps:
    """Dependencies for bio extension agent."""

    current_bio: str


@dataclass
class VisualAttributesDeps:
    """Dependencies for visual attributes generation agent."""

    first_name: str
    last_name: str
    gender: GenderEnum | None
    bio: str | None
    race: RaceEnum | None = None
    faction: FactionEnum | None = None
    equipped_items: list[str] = field(default_factory=list)


@dataclass
class MilestoneLineDeps:
    """Dependencies for the social milestone voice-line agent."""

    dweller1_name: str
    dweller2_name: str
    dweller1_special: str
    dweller2_special: str
    kind: str
    direction: str
    room_name: str
