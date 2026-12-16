"""Catalog and read models for the server-wide "Week of ..." world events."""

from typing import Any, Literal
from uuid import UUID

from sqlmodel import Field, SQLModel

from app.core.enums import IncidentType, RaceEnum, WorldEventStatus
from app.utils.serialize_types import OptionalUTCDateTimeJSON


class WeekTier(SQLModel):
    """A server-wide bounty threshold and the caps every contributing vault earns at it."""

    at: int = Field(ge=1)
    caps: int = Field(ge=1)


class WorldWeek(SQLModel):
    """One week from ``data/vault/world_weeks.json``: a bane, a boon and a shared bounty.

    Banes only shift the incident mix (never the overall rate), so population gates still hold.
    """

    key: str
    title: str
    description: str
    bane: str
    boon: str
    spawn_multipliers: dict[IncidentType, float] = Field(default_factory=dict)
    win_type: IncidentType | None = None
    win_caps: float = 1
    win_xp: float = 1
    recruit_race: RaceEnum | None = None
    recruit_chance: float = Field(default=0, ge=0, le=1)
    pet_carrier_chance: float = Field(default=0, ge=0, le=1)
    caravan_price: float = Field(default=1, gt=0)
    bounty_source: Literal["incident", "pet_carrier", "caravan"]
    bounty_label: str
    tiers: list[WeekTier] = Field(min_length=1)


class WorldWeekTeaser(SQLModel):
    """Next week, named in advance."""

    kind: str
    title: str
    starts_at: OptionalUTCDateTimeJSON = None


class WorldEventRead(SQLModel):
    """Current (or latest) week plus this vault's standing.

    Every field is optional so an empty table yields a valid body instead of an error.
    """

    event_id: UUID | None = None
    kind: str | None = None
    title: str | None = None
    description: str | None = None
    bane: str | None = None
    boon: str | None = None
    bounty_label: str | None = None
    target_amount: int = 0
    progress_amount: int = 0
    participant_count: int = 0
    contribution: int = 0
    status: WorldEventStatus | None = None
    starts_at: OptionalUTCDateTimeJSON = None
    ends_at: OptionalUTCDateTimeJSON = None
    reward: list[dict[str, Any]] = Field(default_factory=list)
    paid_caps: int | None = None
    next_week: WorldWeekTeaser | None = None
