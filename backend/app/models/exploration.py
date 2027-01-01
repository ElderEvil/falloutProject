"""Exploration models for wasteland expeditions."""

import itertools
import math
from datetime import datetime, timedelta
from uuid import UUID

import sqlalchemy as sa
from sqlalchemy import orm
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, SQLModel

from app.core.enums import ExpeditionRunStatus, ExplorationPurpose, ExplorationStatus
from app.models.base import BaseUUIDModel, TimeStampMixin
from app.utils import exploration_carry, road_routes, world_terrain
from app.utils.serialize import serialize_naive_utc_datetime
from app.utils.time import utcnow
from app.utils.types import UTCDateTime

# The trip home takes half the time the same way took outward.
RETURN_LEG_FRACTION = 0.5


def get_utc_now() -> datetime:
    """Get current UTC time."""
    return utcnow()


# Statuses that still occupy the dweller; the run is not finished until it leaves this set.
IN_PROGRESS_STATUSES: tuple[ExplorationStatus, ...] = (ExplorationStatus.ACTIVE, ExplorationStatus.RETURNING)


class ExplorationBase(SQLModel):
    """Base model for explorations."""

    duration: int = Field(ge=1, le=24, description="Duration in hours")
    start_time: datetime = Field(sa_type=UTCDateTime, default_factory=get_utc_now)
    end_time: datetime | None = Field(sa_type=UTCDateTime, default=None)
    status: ExplorationStatus = Field(default=ExplorationStatus.ACTIVE, index=True)

    # Return leg: set when exploring ends, cleared into the terminal outcome on arrival.
    return_started_at: datetime | None = Field(sa_type=UTCDateTime, default=None)
    return_completes_at: datetime | None = Field(sa_type=UTCDateTime, default=None)
    recalled_early: bool = Field(default=False)

    # Spatial movement (slice 1): nullable columns; a run with heading_degrees set moves through the world snapshot
    # instead of generating events over time. Legacy runs keep every column NULL and today's behavior untouched.
    world_version: int | None = Field(default=None, description="World snapshot generator version at departure")
    origin_x: float | None = Field(default=None, description="Departure origin, registry x (slot placement)")
    origin_y: float | None = Field(default=None, description="Departure origin, registry y (slot placement)")
    heading_degrees: float | None = Field(default=None, ge=0, lt=360, description="Compass heading: 0=N, 90=E")
    pos_x: float | None = Field(default=None, description="Authoritative position, registry x")
    pos_y: float | None = Field(default=None, description="Authoritative position, registry y")
    trail: list[dict] = Field(default_factory=list, sa_column=sa.Column(JSONB))
    # The current leg's planned path over found roads, [[x, y, hours from the leg's start], ...] in registry
    # space (app.utils.road_routes). NULL walks the straight heading, as every run did before routing.
    route: list[list[float]] | None = Field(default=None, sa_column=sa.Column(JSONB, nullable=True))
    # Road tollbooths on the current leg (app/services/exploration/tollbooths.py): {"ahead": [{id, x, y, tier}],
    # "passed": [booth ids dealt with this run], "pending": {id, x, y, tier, toll, deadline, notified} | None}.
    # NULL means no booth on the way.
    tolls: dict | None = Field(default=None, sa_column=sa.Column(JSONB, nullable=True))
    position_as_of: datetime | None = Field(
        sa_type=UTCDateTime, default=None, description="Last processed movement timestamp"
    )
    # Encounter pause (slice 3b): set while the dweller is inside a site run.
    # The journey clock is settled at the entry/exit boundaries, so a pause with
    # no tick in between still discounts exactly the paused interval.
    paused_at: datetime | None = Field(
        sa_type=UTCDateTime, default=None, description="When the encounter pause started; NULL when moving"
    )

    events: list[dict] = Field(default_factory=list, sa_column=sa.Column(JSONB))
    loot_collected: list[dict] = Field(default_factory=list, sa_column=sa.Column(JSONB))
    # Overflow loot awaiting a per-item take/sell decision on the return screen.
    unclaimed_loot: list[dict] = Field(
        default_factory=list,
        sa_column=sa.Column(JSONB, nullable=False),
    )

    # Stats at start (for calculations)
    dweller_strength: int = Field(ge=1, le=10)
    dweller_perception: int = Field(ge=1, le=10)
    dweller_endurance: int = Field(ge=1, le=10)
    dweller_charisma: int = Field(ge=1, le=10)
    dweller_intelligence: int = Field(ge=1, le=10)
    dweller_agility: int = Field(ge=1, le=10)
    dweller_luck: int = Field(ge=1, le=10)

    total_distance: int = Field(default=0, ge=0, description="Distance traveled in miles")
    total_caps_found: int = Field(default=0, ge=0)
    enemies_encountered: int = Field(default=0, ge=0)

    stimpaks: int = Field(default=0, ge=0, description="Stimpaks taken on exploration")
    radaways: int = Field(default=0, ge=0, description="Radaways taken on exploration")


class Exploration(BaseUUIDModel, ExplorationBase, TimeStampMixin, table=True):
    """Exploration model with relationships."""

    # One party may be en route to a map point at a time: the index is the backstop, the service
    # pre-check is the friendly error. Roams (target NULL) and returning runs are excluded.
    __table_args__ = (
        sa.Index(
            "uq_exploration_active_target",
            "vault_id",
            "target_location_id",
            unique=True,
            postgresql_where=sa.text("status = 'ACTIVE' AND target_location_id IS NOT NULL"),
            sqlite_where=sa.text("status = 'ACTIVE' AND target_location_id IS NOT NULL"),
        ),
    )

    vault_id: UUID = Field(foreign_key="vault.id", index=True, ondelete="CASCADE")
    dweller_id: UUID = Field(foreign_key="dweller.id", index=True, ondelete="CASCADE")
    # Targeted dispatch (issue 772): set only on a run sent to clear a known map point; null keeps today's free-roam
    # behaviour. SET NULL so retiring a location never deletes the run's history.
    target_location_id: UUID | None = Field(
        default=None, foreign_key="worldlocation.id", nullable=True, ondelete="SET NULL"
    )
    # Clear | trade (issue 1493): a String-backed enum, never a PG enum type, so existing rows and every
    # current code path keep working untouched. Trade runs skip combat, XP and the clear cooldown.
    purpose: ExplorationPurpose = Field(
        default=ExplorationPurpose.CLEAR,
        sa_column=sa.Column(sa.String(16), nullable=False, default=ExplorationPurpose.CLEAR.value),
    )
    # Escalation tier this run faced, snapshotted for deterministic rewards/display.
    clear_tier: int | None = Field(default=None, ge=0)
    # Danger snapshot taken at departure (profile, thresholds, band, per-member damage, lethal). NULL
    # on legacy runs, which resolve under the old binary rule.
    encounter_snapshot: dict | None = Field(default=None, sa_column=sa.Column(JSONB, nullable=True))
    # Base XP per survivor promised by a successful clear, snapshotted at resolution (tier-scaled, before
    # survival/luck/pet bonuses). NULL means the run cleared nothing (wipe, retreat, salvage).
    location_xp: int | None = Field(default=None, ge=0)
    # Party dispatch (issue 772): set when this run was sent as a team; null keeps today's solo free-roam behaviour.
    # SET NULL so deleting the team at finalize never orphans the run's history.
    team_id: UUID | None = Field(default=None, foreign_key="team.id", nullable=True, ondelete="SET NULL", index=True)

    def is_active(self) -> bool:
        """Check if exploration is still active."""
        return self.status == ExplorationStatus.ACTIVE

    def is_returning(self) -> bool:
        """Check if the dweller is on the way home from the wasteland."""
        return self.status == ExplorationStatus.RETURNING

    def is_in_progress(self) -> bool:
        """Check if the run is ongoing, whether exploring or returning."""
        return self.status in IN_PROGRESS_STATUSES

    def is_dispatch_run(self) -> bool:
        """True when this run targets a specific map point (issue 772)."""
        return self.target_location_id is not None

    def is_completed(self) -> bool:
        """Check if exploration is completed."""
        return self.status == ExplorationStatus.COMPLETED

    @property
    def carry_capacity(self) -> int:
        """Slots the explorer's pack holds, derived from Strength at departure."""
        return exploration_carry.carry_capacity(self.dweller_strength)

    @property
    def pack_slots_used(self) -> int:
        """Slots currently taken by the carried loot."""
        return exploration_carry.pack_slots_used(self.loot_collected)

    def has_pack_room(self, quantity: int = 1) -> bool:
        """Whether one more find of this quantity fits; finds are never split."""
        needed = exploration_carry.pack_slots({"quantity": quantity})
        return self.pack_slots_used + needed <= self.carry_capacity

    @property
    def is_pack_full(self) -> bool:
        """Whether the pack has no slots left; the tick sends the dweller home."""
        return self.pack_slots_used >= self.carry_capacity

    def elapsed_time_seconds(self) -> int:
        """Calculate elapsed time in seconds, frozen once the run ends or while an encounter pauses it."""
        now = self.end_time or self.paused_at or utcnow()
        return int((now - self.start_time).total_seconds())

    def exploring_seconds(self) -> int:
        """Seconds actually spent exploring, capped at the planned duration."""
        end = self.return_started_at or utcnow()
        cap = self.duration * 3600
        if self.heading_degrees is not None:
            # Spatial runs explore for the outbound half of the plan; the return leg retraces the traveled path at the
            # same speed.
            cap = int(cap / 2)
        return min(max(0, int((end - self.start_time).total_seconds())), cap)

    def exploring_progress_percentage(self) -> float:
        """Exploration progress at the moment exploring ended (0-100)."""
        total = self.duration * 3600
        if total <= 0:
            return 100.0
        return min(100.0, (self.exploring_seconds() / total) * 100)

    def progress_percentage(self) -> float:
        """Calculate progress as percentage (0-100)."""
        if not self.is_active():
            return 100.0
        elapsed = self.elapsed_time_seconds()
        total = self.duration * 3600
        return min(100.0, (elapsed / total) * 100)

    def time_remaining_seconds(self) -> int:
        """Calculate time remaining in seconds."""
        if not self.is_active():
            return 0
        total_seconds = self.duration * 3600
        elapsed = self.elapsed_time_seconds()
        return max(0, total_seconds - elapsed)

    def _spatial_traveled(self) -> float:
        """Distance from origin to the current position; 0 when fields are missing."""
        origin_x = self.origin_x
        origin_y = self.origin_y
        pos_x = self.pos_x
        pos_y = self.pos_y
        if origin_x is None or origin_y is None or pos_x is None or pos_y is None:
            return 0.0
        return math.dist((origin_x, origin_y), (pos_x, pos_y))

    @property
    def pending_toll(self) -> dict | None:
        """The tollbooth this run is stopped at, waiting for the player; None while on the move."""
        return (self.tolls or {}).get("pending")

    def is_redirected(self) -> bool:
        """True once the run was turned toward a map point mid-journey (issue 1840)."""
        return any(step.get("redirect") for step in self.trail)

    def aim_home(self) -> None:
        """Turn the run for home: a redirected run walks straight back, a routed one retraces its route."""
        origin_x, origin_y, pos_x, pos_y = self.origin_x, self.origin_y, self.pos_x, self.pos_y
        if origin_x is None or origin_y is None or pos_x is None or pos_y is None:
            return
        if self.is_redirected():
            self.heading_degrees = world_terrain.heading_to((origin_x, origin_y), (pos_x, pos_y))
            self.route = None
        elif self.route:
            self.route = road_routes.back(self.route, road_routes.hours_at(self.route, (pos_x, pos_y)))

    def return_hours(self) -> float:
        """How long the trip home takes from where the run stands (call after aim_home)."""
        from app.core.game_config import game_config

        if self.route:
            return self.route[-1][2] * RETURN_LEG_FRACTION
        return self._spatial_traveled() * game_config.exploration.dispatch.travel_hours_per_unit * RETURN_LEG_FRACTION

    def return_progress(self, now: datetime) -> float:
        """Share of the way home covered by *now*, from the leg's own timestamps (0-1)."""
        if self.return_started_at is None or self.return_completes_at is None:
            return 0.0
        leg = (self.return_completes_at - self.return_started_at).total_seconds()
        if leg <= 0:
            return 1.0
        return min(1.0, max(0.0, (now - self.return_started_at).total_seconds() / leg))

    def start_return(self, *, recalled: bool = False) -> None:
        """Begin the trip home, lasting half the time spent exploring."""
        now = utcnow()
        exploring_seconds = self.exploring_seconds()
        self.return_started_at = now
        if self.heading_degrees is not None:
            self.aim_home()
            self.return_completes_at = now + timedelta(hours=self.return_hours())
        else:
            self.return_completes_at = now + timedelta(seconds=int(exploring_seconds * RETURN_LEG_FRACTION))
        self.recalled_early = recalled
        self.status = ExplorationStatus.RETURNING
        # Turning home walks away from a booth the run was stopped at: nothing left to answer.
        if self.tolls and self.tolls.get("pending"):
            self.tolls = {**self.tolls, "pending": None}

    def return_time_remaining_seconds(self) -> int:
        """Seconds until the dweller arrives home; 0 unless returning."""
        if not self.is_returning() or self.return_completes_at is None:
            return 0
        now = self.paused_at or utcnow()
        return max(0, math.ceil((self.return_completes_at - now).total_seconds()))

    def journey_distance(self) -> int:
        """Miles covered by a spatial run, measured from the path it walked.

        Spatial runs move through the world snapshot — they update `pos_x`/`pos_y` and append to
        `trail`, and never touch `total_distance`, which only the legacy event generator increments.
        The trail is therefore the only record: the farthest point the run reached, counted twice
        when it came home along the same line, since the return leg retraces that path.
        """
        if self.world_version is None or not self.trail:
            return self.total_distance
        if self.origin_x is None or self.origin_y is None:
            return self.total_distance
        origin = (self.origin_x, self.origin_y)
        points = [(float(step["x"]), float(step["y"])) for step in self.trail if "x" in step and "y" in step]
        redirected = self.is_redirected()
        if redirected or self.route:
            # A redirected run doglegs out and walks straight home; a routed one bends along roads and retraces
            # them home: measure the path, not the reach.
            walked = sum(itertools.starmap(math.dist, itertools.pairwise([origin, *points])))
            if self.return_started_at is not None and points:
                walked += math.dist(points[-1], origin) if redirected else walked
            return max(self.total_distance, round(walked))
        farthest = max(
            (
                math.dist(origin, (float(step["x"]), float(step["y"])))
                for step in self.trail
                if "x" in step and "y" in step
            ),
            default=0.0,
        )
        legs = 2 if self.return_started_at is not None else 1
        return max(self.total_distance, round(farthest * legs))

    def finalize_return(self) -> None:
        """Finish the run once the dweller is home, preserving the outcome."""
        if self.recalled_early:
            self.recall()
        else:
            self.complete()
        # Settle the distance here, with the rest of the terminal outcome: the report is built from
        # it, and a spatial run would otherwise arrive home claiming 0 miles.
        self.total_distance = self.journey_distance()

    def complete(self) -> None:
        """Mark exploration as completed."""
        self.status = ExplorationStatus.COMPLETED
        self.end_time = utcnow()

    def recall(self) -> None:
        """Mark exploration as recalled (early return)."""
        self.status = ExplorationStatus.RECALLED
        self.end_time = utcnow()

    def abandon(self) -> None:
        """End the journey for good: its dweller is gone, so there is no return leg or payout."""
        self.recall()
        self.return_started_at = None
        self.return_completes_at = None
        self.paused_at = None
        self.unclaimed_loot = []

    def add_event(
        self,
        event_type: str,
        description: str,
        loot: dict | None = None,
        location_name: str | None = None,
        location_id: UUID | None = None,
        coord_x: float | None = None,
        coord_y: float | None = None,
        health_loss: int | None = None,
        health_restored: int | None = None,
        radiation_gain: int | None = None,
        radiation_removed: int | None = None,
    ) -> dict:
        """Add an event to the journey log and return the record so callers can publish it (e.g. SSE)."""
        event = {
            "type": event_type,
            "description": description,
            "timestamp": serialize_naive_utc_datetime(utcnow()),
            "time_elapsed_hours": round(self.elapsed_time_seconds() / 3600, 2),
        }
        if loot:
            event["loot"] = loot
        if location_name:
            event["location_name"] = location_name
        if location_id is not None:
            event["location_id"] = str(location_id)
        if coord_x is not None:
            event["coord_x"] = coord_x
        if coord_y is not None:
            event["coord_y"] = coord_y
        if health_loss is not None:
            event["health_loss"] = health_loss
        if health_restored is not None:
            event["health_restored"] = health_restored
        if radiation_gain is not None:
            event["radiation_gain"] = radiation_gain
        if radiation_removed is not None:
            event["radiation_removed"] = radiation_removed
        self.events.append(event)
        # Flag the field as modified so SQLAlchemy tracks the change
        orm.attributes.flag_modified(self, "events")
        return event

    def add_loot(self, item_name: str, quantity: int = 1, rarity: str = "common", item_type: str = "junk") -> bool:
        """Add loot to the collected items, refusing it whole when the pack has no room."""
        entry = {
            "item_name": item_name,
            "quantity": quantity,
            "rarity": rarity,
            "item_type": item_type,
            "found_at": serialize_naive_utc_datetime(utcnow()),
        }
        if exploration_carry.pack_slots(entry) > 0 and not self.has_pack_room(quantity):
            return False
        self.loot_collected.append(entry)
        # Flag the field as modified so SQLAlchemy tracks the change
        orm.attributes.flag_modified(self, "loot_collected")
        return True


# Statuses that still accept room resolutions; at most one open run per exploration and per vault+site (partial unique
# indexes below).
OPEN_STATUSES: tuple[ExpeditionRunStatus, ...] = (ExpeditionRunStatus.IN_ROOM,)

# Statuses that end a run and start the per-vault+site cooldown (D2-B).
TERMINAL_STATUSES: tuple[ExpeditionRunStatus, ...] = (
    ExpeditionRunStatus.DEFEATED,
    ExpeditionRunStatus.CLEARED,
    ExpeditionRunStatus.RETREATED,
    ExpeditionRunStatus.DIED,
)

# Statuses that consume a journey encounter: completion, defeat or death. A retreat stays resumable for the rest of
# the journey, so it is terminal but not consuming.
CONSUMING_STATUSES: tuple[ExpeditionRunStatus, ...] = (
    ExpeditionRunStatus.DEFEATED,
    ExpeditionRunStatus.CLEARED,
    ExpeditionRunStatus.DIED,
)


class ExpeditionRun(BaseUUIDModel, TimeStampMixin, table=True):
    """One attempt at an expedition site: room cursor plus cooldown record."""

    __table_args__ = (
        sa.Index(
            "uq_expeditionrun_open_exploration",
            "exploration_id",
            unique=True,
            postgresql_where=sa.text("status = 'IN_ROOM'"),
            sqlite_where=sa.text("status = 'IN_ROOM'"),
        ),
        sa.Index(
            "uq_expeditionrun_open_vault_site",
            "vault_id",
            "site_id",
            unique=True,
            postgresql_where=sa.text("status = 'IN_ROOM'"),
            sqlite_where=sa.text("status = 'IN_ROOM'"),
        ),
    )

    exploration_id: UUID = Field(foreign_key="exploration.id", index=True, ondelete="CASCADE")
    vault_id: UUID = Field(foreign_key="vault.id", index=True, ondelete="CASCADE")
    site_id: str = Field(max_length=64, index=True)
    room_cursor: int = Field(default=0, ge=0)
    status: ExpeditionRunStatus = Field(default=ExpeditionRunStatus.IN_ROOM, index=True)
    flags: dict = Field(default_factory=dict, sa_column=sa.Column(JSONB))
    # Terminal timestamp: set when the run reaches any terminal state
    # (CLEARED/RETREATED/DIED) and backs the 7-day per-vault+site cooldown.
    finished_at: datetime | None = Field(sa_type=UTCDateTime, default=None)

    def is_open(self) -> bool:
        """Return whether the run still accepts room resolutions."""
        return self.status in OPEN_STATUSES
