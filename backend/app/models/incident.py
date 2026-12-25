"""Incident models for combat events and vault disasters."""

import math
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING
from uuid import UUID

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.mutable import MutableList
from sqlmodel import Field, Relationship, SQLModel

from app.core.enums import DamageChannel, HazardTeam, IncidentFamily, IncidentObjective, IncidentStatus, IncidentType
from app.models.base import BaseUUIDModel, TimeStampMixin
from app.utils.time import utcnow
from app.utils.types import UTCDateTime

if TYPE_CHECKING:
    from app.models.team import Team


@dataclass(frozen=True)
class IncidentDefinition:
    family: IncidentFamily
    objective: IncidentObjective
    progress_label: str
    response_label: str
    risk_kind: str


INCIDENT_DEFINITIONS: dict[IncidentType, IncidentDefinition] = {
    IncidentType.FIRE: IncidentDefinition(
        IncidentFamily.HAZARD, IncidentObjective.CONTAIN, "Fire contained", "Send responders", "spread"
    ),
    IncidentType.RADROACH_INFESTATION: IncidentDefinition(
        IncidentFamily.INFESTATION, IncidentObjective.DEFEAT, "Infestation contained", "Send responders", "spread"
    ),
    IncidentType.MOLE_RAT_ATTACK: IncidentDefinition(
        IncidentFamily.INFESTATION, IncidentObjective.DEFEAT, "Infestation contained", "Send responders", "spread"
    ),
    IncidentType.RADSCORPION_ATTACK: IncidentDefinition(
        IncidentFamily.INFESTATION, IncidentObjective.DEFEAT, "Infestation contained", "Send responders", "radiation"
    ),
    IncidentType.RAIDER_ATTACK: IncidentDefinition(
        IncidentFamily.INTRUSION, IncidentObjective.DEFEAT, "Intruders neutralized", "Send defenders", "breach"
    ),
    IncidentType.SYNTH_RAID: IncidentDefinition(
        IncidentFamily.INTRUSION, IncidentObjective.DEFEAT, "Synths neutralized", "Send defenders", "breach"
    ),
    IncidentType.DEATHCLAW_ATTACK: IncidentDefinition(
        IncidentFamily.INTRUSION, IncidentObjective.DEFEAT, "Intruders neutralized", "Send defenders", "breach"
    ),
    IncidentType.FERAL_GHOUL_ATTACK: IncidentDefinition(
        IncidentFamily.INTRUSION, IncidentObjective.DEFEAT, "Intruders neutralized", "Send defenders", "breach"
    ),
}


def get_incident_definition(incident_type: IncidentType) -> IncidentDefinition:
    """Return the UI and rules contract for an incident type."""
    return INCIDENT_DEFINITIONS[incident_type]


@dataclass(frozen=True)
class IncidentEffects:
    """The damage channel an incident deals and whether it also irradiates."""

    damage: DamageChannel
    irradiates: bool


def effects_for_incident_type(incident_type: IncidentType) -> IncidentEffects:
    """Damage/radiation contract per incident type: FIRE deals fire damage; RADSCORPION_ATTACK
    deals physical damage and irradiates; every other type deals physical damage only.
    """
    if incident_type == IncidentType.FIRE:
        return IncidentEffects(DamageChannel.FIRE, irradiates=False)
    if incident_type == IncidentType.RADSCORPION_ATTACK:
        return IncidentEffects(DamageChannel.PHYSICAL, irradiates=True)
    return IncidentEffects(DamageChannel.PHYSICAL, irradiates=False)


#: Incident types that train a standing hazard team, keyed to the team they feed.
#: Only genuinely contaminating hazards qualify: intruder and infestation combat
#: (raiders, roaches, mole rats, ghouls, deathclaws) earns no team place.
HAZARD_TEAM_INCIDENT_TYPES: dict[HazardTeam, frozenset[IncidentType]] = {
    HazardTeam.FIRE: frozenset({IncidentType.FIRE}),
    HazardTeam.RADIATION: frozenset({IncidentType.RADSCORPION_ATTACK}),
}

#: Reverse lookup: incident type → the team it trains, when it trains one.
_TEAM_BY_INCIDENT_TYPE: dict[IncidentType, HazardTeam] = {
    incident_type: team
    for team, incident_types in HAZARD_TEAM_INCIDENT_TYPES.items()
    for incident_type in incident_types
}


def hazard_team_for(incident_type: IncidentType) -> HazardTeam | None:
    """The team an incident type trains, or None when it is not a contamination hazard."""
    return _TEAM_BY_INCIDENT_TYPE.get(incident_type)


class IncidentBase(SQLModel):
    """Base model for incidents."""

    type: IncidentType = Field(index=True)
    status: IncidentStatus = Field(default=IncidentStatus.ACTIVE, index=True)
    difficulty: int = Field(ge=1, le=10, description="Difficulty level of the incident")
    start_time: datetime = Field(sa_type=UTCDateTime, default_factory=utcnow)
    #: When the incident last spread; NULL before the first spread. Starts a fresh escalation window,
    #: so ``start_time`` keeps meaning "when this incident spawned".
    last_spread_time: datetime | None = Field(sa_type=UTCDateTime, default=None)
    end_time: datetime | None = Field(sa_type=UTCDateTime, default=None)
    duration: int = Field(default=60, ge=10, description="Duration in seconds before auto-spreading")

    damage_dealt: int = Field(default=0, ge=0, description="Total damage dealt to dwellers")
    enemies_defeated: int = Field(default=0, ge=0, description="Number of enemies defeated")
    combat_progress: float = Field(
        default=0.0,
        ge=0.0,
        description="Cumulative fractional enemies defeated (survives int truncation between ticks)",
    )

    loot: dict | None = Field(default=None, sa_column=sa.Column(JSONB), description="Rewards from incident")
    # Overflow loot awaiting a per-item take/sell decision in the aftermath.
    unclaimed_loot: list[dict] = Field(
        default_factory=list,
        sa_column=sa.Column(JSONB, nullable=False),
    )

    #: MutableList, not a bare JSONB: ``spread_to_room`` appends in place, and a plain column never sees that write.
    rooms_affected: list[str] = Field(
        default_factory=list,
        sa_column=sa.Column(MutableList.as_mutable(JSONB)),
        description="Rooms this incident has spread into",
    )
    spread_count: int = Field(default=0, ge=0, description="Number of times incident has spread")


class Incident(BaseUUIDModel, IncidentBase, TimeStampMixin, table=True):
    """Incident model with relationships."""

    vault_id: UUID = Field(foreign_key="vault.id", index=True, ondelete="CASCADE")
    room_id: UUID = Field(foreign_key="room.id", index=True, ondelete="CASCADE")

    teams: list["Team"] = Relationship(
        back_populates="incident",
        sa_relationship_kwargs={"cascade": "all, delete-orphan"},
    )

    def is_active(self) -> bool:
        """Check if incident is still active."""
        return self.status == IncidentStatus.ACTIVE

    def hold_seconds(self) -> int:
        """Seconds the attackers are still kept outside before the fight starts; 0 once it has."""
        return max(0, math.ceil((self.start_time - utcnow()).total_seconds()))

    def elapsed_time(self) -> int:
        """Calculate elapsed time since incident started."""
        return int((utcnow() - self.start_time).total_seconds())

    def time_since_spread(self) -> int:
        """Seconds into the current escalation window: since the last spread, or since spawn."""
        return int((utcnow() - (self.last_spread_time or self.start_time)).total_seconds())

    def resolve(self, success: bool = True) -> None:
        """Resolve the incident."""
        self.status = IncidentStatus.RESOLVED if success else IncidentStatus.FAILED
        self.end_time = utcnow()

    def spread_to_room(self, room_id: str) -> bool:
        """Mark incident as spreading to a new room, starting a fresh escalation window.

        Returns False when the room is already affected: that is not a spread, so it neither grows
        ``spread_count`` nor moves the escalation clock.
        """
        if room_id in self.rooms_affected:
            return False
        self.rooms_affected.append(room_id)
        self.spread_count += 1
        self.status = IncidentStatus.SPREADING
        self.last_spread_time = utcnow()
        return True


class IncidentParticipant(BaseUUIDModel, TimeStampMixin, table=True):
    """A dweller who stood in an incident as a defender.

    The only durable participation ledger — responders are re-resolved from room occupancy
    every round. One row per (incident, dweller) so a long incident cannot count twice;
    written inside the round's transaction so a failed round leaves no trace.
    """

    __tablename__ = "incident_participant"

    incident_id: UUID = Field(foreign_key="incident.id", index=True, ondelete="CASCADE")
    dweller_id: UUID = Field(foreign_key="dweller.id", index=True, ondelete="CASCADE")

    __table_args__ = (sa.UniqueConstraint("incident_id", "dweller_id", name="uq_incident_participant"),)
