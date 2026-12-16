"""Game state model for tracking vault game loop sessions."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import JSON, BigInteger, Boolean, Column, false
from sqlmodel import Field, SQLModel

from app.models.base import BaseUUIDModel, TimeStampMixin
from app.utils.time import utcnow
from app.utils.types import UTCDateTime

USER_ONLINE_TIMEOUT_SECONDS = 600


class GameStateBase(SQLModel):
    """Base model for game state tracking."""

    last_tick_time: datetime = Field(sa_type=UTCDateTime, default_factory=utcnow)
    last_activity_time: datetime = Field(
        sa_type=UTCDateTime, default_factory=utcnow, description="Last user activity timestamp"
    )
    last_presence_at: datetime | None = Field(
        sa_type=UTCDateTime, default=None, description="Last visibility-gated vault-view heartbeat; spawn gating only"
    )
    is_active: bool = Field(default=True, description="Whether the vault game loop is active")
    is_paused: bool = Field(default=False, description="Whether the vault is manually paused by player")
    achievement_tracks_initialized: bool = Field(
        default=False, sa_column=Column(Boolean, nullable=False, server_default=false())
    )
    daily_objectives_period: datetime | None = Field(sa_type=UTCDateTime, default=None)
    weekly_objectives_period: datetime | None = Field(sa_type=UTCDateTime, default=None)
    # NULL means the vault has not adopted the rotation yet; the first ensure call rolls immediately.
    daily_quests_period: datetime | None = Field(sa_type=UTCDateTime, default=None)
    weekly_quests_period: datetime | None = Field(sa_type=UTCDateTime, default=None)
    total_game_time: int = Field(default=0, ge=0, description="Total seconds the vault has been active")
    water_empty_since: datetime | None = Field(
        sa_type=UTCDateTime, default=None, description="When vault water last hit zero; None while water is available"
    )
    food_deprived_ms: int = Field(
        default=0,
        sa_column=Column(BigInteger, nullable=False, server_default="0"),
        description="Active milliseconds accumulated at zero food",
    )
    water_deprived_ms: int = Field(
        default=0,
        sa_column=Column(BigInteger, nullable=False, server_default="0"),
        description="Active milliseconds accumulated at zero water",
    )
    paused_at: datetime | None = Field(sa_type=UTCDateTime, default=None, description="When the vault was last paused")
    resumed_at: datetime | None = Field(
        sa_type=UTCDateTime, default=None, description="When the vault was last resumed"
    )


class GameState(BaseUUIDModel, GameStateBase, TimeStampMixin, table=True):
    """Game state model linked to a specific vault."""

    resource_remainders: dict[str, float] = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))
    recent_tick_ids: list[str] = Field(
        default_factory=list, sa_column=Column(JSON, nullable=False, server_default="[]")
    )
    # One bucketed vitals reading per entry; the empty list is correct for vaults that predate sampling.
    vitals_samples: list[dict] = Field(
        default_factory=list, sa_column=Column(JSON, nullable=False, server_default="[]")
    )

    vault_id: UUID = Field(foreign_key="vault.id", unique=True, index=True, ondelete="CASCADE")

    def calculate_offline_time(self) -> int:
        """Calculate seconds since last tick."""
        return int((utcnow() - self.last_tick_time).total_seconds())

    def pause(self) -> None:
        """Pause the game state."""
        if not self.is_paused:
            self.is_paused = True
            self.paused_at = utcnow()

    def resume(self) -> None:
        """Resume the game state."""
        resumed_at = utcnow()
        if self.is_paused and self.paused_at:
            paused_since = max(self.paused_at, self.last_tick_time)
            if resumed_at > paused_since:
                self.last_tick_time += resumed_at - paused_since
        self.is_paused = False
        self.resumed_at = resumed_at

    def update_tick(self, seconds_passed: int) -> None:
        """Update the game state after a tick."""
        self.last_tick_time = utcnow()
        self.total_game_time += seconds_passed

    def update_activity(self) -> None:
        """Update the last activity timestamp to now."""
        self.last_activity_time = utcnow()

    @property
    def last_seen_at(self) -> datetime:
        """The owner's last request or vault-view heartbeat, whichever is later."""
        presence = self.last_presence_at
        return self.last_activity_time if presence is None else max(self.last_activity_time, presence)

    def is_user_online(self, timeout_seconds: int = USER_ONLINE_TIMEOUT_SECONDS) -> bool:
        """Check if user has been active within the timeout window (default 10 minutes)."""
        return (utcnow() - self.last_activity_time).total_seconds() <= timeout_seconds
