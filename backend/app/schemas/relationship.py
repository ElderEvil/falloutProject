"""Pydantic schemas for relationship management."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from sqlmodel import SQLModel
from sqlmodel.main import SQLModelConfig

from app.core.enums import RelationshipTypeEnum
from app.models.relationship import RelationshipBase
from app.options.ambient import AmbientKind


class RelationshipCreate(SQLModel):
    """Schema for creating a new relationship."""

    dweller_1_id: UUID
    dweller_2_id: UUID


class RelationshipUpdate(SQLModel):
    """Schema for updating a relationship."""

    relationship_type: RelationshipTypeEnum | None = None
    affinity: int | None = None

    model_config = SQLModelConfig(use_enum_values=True)


class RelationshipRead(RelationshipBase):
    """Schema for reading a relationship."""

    id: UUID

    model_config = SQLModelConfig(from_attributes=True, use_enum_values=True)


class VaultRelationshipRead(RelationshipRead):
    """Relationship with its current bond pace and the factors behind it."""

    bond_change_per_tick: int
    bond_tick_seconds: int
    conception_potential: Literal["possible", "race", "age", "gender"]
    same_race: bool
    average_charisma: int
    can_make_partners: bool
    discomfort_severity: Literal["mild", "moderate", "strong"] | None = None
    discomfort_source: Literal["feral", "mutant", "behemoth", "synth_gen_1", "synth_gen_2"] | None = None
    tension_tier: Literal["friction", "rivalry", "feud"] | None = None
    tension_next_at: int | None = None
    shares_room: bool = False
    ambient_kind: AmbientKind | None = None
    ambient_last_kind: AmbientKind | None = None
    ambient_last_at: datetime | None = None
    ambient_line: str | None = None


class CompatibilityScore(SQLModel):
    """Compatibility score between two dwellers."""

    dweller_1_id: UUID
    dweller_2_id: UUID
    score: float  # 0.0 - 1.0
    special_score: float
    happiness_score: float
    level_score: float
    proximity_score: float


class RelationshipAction(SQLModel):
    """Action to perform on a relationship."""

    action: str  # 'romance', 'partner', 'break_up'
