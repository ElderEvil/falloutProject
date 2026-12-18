"""Exploration schemas for wasteland expeditions."""

from typing import Literal
from uuid import UUID

from pydantic import Field, field_validator, model_validator
from sqlmodel import SQLModel

from app.core.enums import ExplorationPurpose, ExplorationStatus
from app.utils.serialize_types import OptionalUTCDateTimeJSON, UTCDateTimeJSON


class ExplorationBase(SQLModel):
    """Base exploration schema."""

    duration: int = Field(ge=1, le=24, description="Duration in hours")


class ExplorationCreate(ExplorationBase):
    """Schema for creating a new exploration."""

    dweller_id: UUID
    vault_id: UUID
    duration: int = Field(default=4, ge=1, le=24)
    stimpaks: int = Field(default=0, ge=0)
    radaways: int = Field(default=0, ge=0)


class ExplorationUpdate(SQLModel):
    """Schema for updating an exploration."""

    status: ExplorationStatus | None = None
    end_time: OptionalUTCDateTimeJSON = None
    total_distance: int | None = None
    total_caps_found: int | None = None
    enemies_encountered: int | None = None


class PendingTollRead(SQLModel):
    """The tollbooth a run is stopped at: where, the caps asked, and when it detours on its own."""

    id: str
    x: float
    y: float
    tier: int
    toll: int
    deadline: str


class TollboothAnswerRequest(SQLModel):
    """The player's answer to a tollbooth stop, naming the booth so a replayed answer cannot settle a later one."""

    booth_id: str
    choice: Literal["pay", "fight", "detour"]


class ExplorationRead(ExplorationBase):
    """Schema for reading exploration data."""

    id: UUID
    vault_id: UUID
    dweller_id: UUID
    # Map point this run was sent to clear; None for free-roam runs.
    target_location_id: UUID | None = None
    status: ExplorationStatus
    start_time: UTCDateTimeJSON
    end_time: OptionalUTCDateTimeJSON
    return_started_at: OptionalUTCDateTimeJSON
    return_completes_at: OptionalUTCDateTimeJSON
    recalled_early: bool
    events: list[dict]
    loot_collected: list[dict]
    # Derived from Strength and the carried loot, never stored.
    carry_capacity: int
    pack_slots_used: int
    total_distance: int
    total_caps_found: int
    enemies_encountered: int
    created_at: UTCDateTimeJSON
    updated_at: UTCDateTimeJSON

    # SPECIAL stats at start
    dweller_strength: int
    dweller_perception: int
    dweller_endurance: int
    dweller_charisma: int
    dweller_intelligence: int
    dweller_agility: int
    dweller_luck: int
    stimpaks: int
    radaways: int

    # Spatial movement (slice 1): null for legacy runs.
    world_version: int | None = None
    origin_x: float | None = None
    origin_y: float | None = None
    heading_degrees: float | None = None
    pos_x: float | None = None
    pos_y: float | None = None
    trail: list[dict] = Field(default_factory=list)
    # The current leg's planned road path in registry space, [[x, y, hours from the leg's start], ...];
    # null walks the straight heading.
    route: list[list[float]] | None = None
    position_as_of: OptionalUTCDateTimeJSON = None

    @field_validator("trail", mode="before")
    @classmethod
    def _legacy_trail(cls, value: list[dict] | None) -> list[dict]:
        """Rows written before the trail column carry NULL, not []."""
        return [] if value is None else value

    # Encounter pause timestamp; NULL while the journey clock is running.
    paused_at: OptionalUTCDateTimeJSON = None
    # Set while the run waits at a road tollbooth for the player's answer.
    pending_toll: PendingTollRead | None = None


class ExplorationReadShort(SQLModel):
    """Schema for reading exploration data (short version for lists)."""

    id: UUID
    vault_id: UUID
    dweller_id: UUID
    target_location_id: UUID | None = None
    status: ExplorationStatus
    start_time: UTCDateTimeJSON
    paused_at: OptionalUTCDateTimeJSON = None
    end_time: OptionalUTCDateTimeJSON
    return_started_at: OptionalUTCDateTimeJSON
    return_completes_at: OptionalUTCDateTimeJSON
    duration: int
    # The explorer cards render recent activity, item count and pack fill from the list payload,
    # so these must stay in the short schema; omitting them reads as "no loot, empty pack".
    events: list[dict]
    loot_collected: list[dict]
    total_distance: int
    total_caps_found: int
    enemies_encountered: int
    stimpaks: int
    radaways: int
    # Derived from Strength and the carried loot, never stored.
    carry_capacity: int
    pack_slots_used: int
    dweller_strength: int
    # Authoritative registry position for spatial runs (map markers); null on legacy runs.
    pos_x: float | None = None
    pos_y: float | None = None
    # The current leg's planned road path in registry space, [[x, y, hours from the leg's start], ...];
    # null walks the straight heading.
    route: list[list[float]] | None = None
    # Set while the run waits at a road tollbooth; the explorer card offers the answer.
    pending_toll: PendingTollRead | None = None


class ExplorationPartyMemberRead(SQLModel):
    """Exploration dispatch party member read schema (mirrors QuestPartyMemberRead)."""

    id: UUID
    exploration_id: UUID
    vault_id: UUID
    dweller_id: UUID
    slot_number: int
    status: str
    created_at: str | None = None
    updated_at: str | None = None


class ExplorationProgress(SQLModel):
    """Schema for exploration progress updates."""

    id: UUID
    status: ExplorationStatus
    progress_percentage: float = Field(ge=0, le=100)
    time_remaining_seconds: int
    elapsed_time_seconds: int
    return_completes_at: OptionalUTCDateTimeJSON = None
    return_time_remaining_seconds: int = 0
    events: list[dict]
    loot_collected: list[dict]
    stimpaks: int
    radaways: int


class ExplorationEvent(SQLModel):
    """Schema for exploration events."""

    type: str
    description: str
    timestamp: str
    time_elapsed_hours: float
    loot: dict | None = None


class ExplorationSendRequest(SQLModel):
    """Single departure boundary: dweller_ids (or legacy dweller_id) is the roster;
    target_location_id present = travel-and-clear, absent = roam (one dweller only).
    """

    dweller_id: UUID | None = Field(default=None, description="Single dweller (legacy/roam)")
    dweller_ids: list[UUID] | None = Field(
        default=None, min_length=1, description="Roster; up to the party limit when clearing"
    )
    target_location_id: UUID | None = Field(
        default=None, description="Known place to travel to and clear; omit to roam"
    )
    heading_degrees: float | None = Field(
        default=None, ge=0, lt=360, description="Compass heading (0=N, 90=E) for a spatial roam"
    )
    duration: int = Field(default=4, ge=1, le=24, description="Duration in hours (roam only)")
    stimpaks: int = Field(default=0, ge=0, le=25, description="Number of Stimpaks to bring")
    radaways: int = Field(default=0, ge=0, le=25, description="Number of Radaways to bring")

    @model_validator(mode="after")
    def _single_roster_source(self) -> "ExplorationSendRequest":
        """Reject conflicting roster fields instead of silently preferring one."""
        if self.dweller_id is not None and self.dweller_ids is not None:
            raise ValueError("Provide either dweller_id or dweller_ids, not both")
        return self


class ExplorationRedirectRequest(SQLModel):
    """Steer a solo explorer: toward a known clearable map point (issue 1840), or a roamer onto a heading."""

    location_id: UUID | None = None
    heading_degrees: float | None = None


class ExpeditionDispatchRequest(SQLModel):
    """Dispatch a party to a map point: clear a site, or trade with a settlement."""

    dweller_ids: list[UUID] = Field(min_length=1, description="Party of 1-3 dwellers, no leader")
    location_id: UUID
    stimpaks: int = Field(default=0, ge=0, le=25, description="Number of Stimpaks to bring")
    radaways: int = Field(default=0, ge=0, le=25, description="Number of Radaways to bring")
    purpose: ExplorationPurpose = Field(default=ExplorationPurpose.CLEAR, description="clear or trade")


class ExplorationCompleteResponse(SQLModel):
    """Schema for completed exploration response."""

    exploration: ExplorationRead
    rewards_summary: dict | None = Field(
        default=None, description="Rewards summary, or None while the dweller is still returning"
    )


class PendingOverflowRead(SQLModel):
    """Unresolved exploration loot that should be shown on the return screen."""

    exploration_id: UUID
    dweller_id: UUID
    unclaimed_loot: list[dict]


class RoutePreview(SQLModel):
    """The way a leg to a known place would go: registry [x, y] waypoints and its travel hours."""

    points: list[list[float]]
    hours: int
    on_road: bool
    #: Ids of the found tollbooths the route passes, in walking order, and the caps they ask together.
    tollbooths: list[str] = []
    toll: int = 0


class HeadingSuggestion(SQLModel):
    """A server-suggested compass heading for an auto departure; null without a placement."""

    heading_degrees: float | None = None
