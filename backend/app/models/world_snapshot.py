"""Persisted generated world snapshot (recipe + terrain + slots in one row).

One row per (world_id, generator_version), written explicitly once and read back; never
regenerated on request. Terrain/slots are JSONB alongside the recipe fingerprint and a
checksum — deployment needs no filesystem artifacts.
"""

from sqlalchemy import Column, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, SQLModel

from app.models.base import BaseUUIDModel, TimeStampMixin


class WorldSnapshotBase(SQLModel):
    """Recipe identity and generated payload for a single world version."""

    world_id: str = Field(max_length=32, index=True)
    generator_version: int = Field(ge=1)
    seed: str = Field(max_length=64)
    # Full generation config, as stored JSON, so the recipe is self-contained.
    config: dict = Field(default_factory=dict, sa_column=Column(JSONB, nullable=False))
    # Stable recipe fingerprint (hash of version/seed/config/anchors).
    recipe_fingerprint: str = Field(max_length=64, index=True)
    # Checksum of the canonical snapshot payload (terrain + slots).
    snapshot_checksum: str = Field(max_length=64)
    # Generated terrain cells (row-major) and land-safe slots.
    terrain: list[str] = Field(default_factory=list, sa_column=Column(JSONB, nullable=False))
    slots: list[dict] = Field(default_factory=list, sa_column=Column(JSONB, nullable=False))
    # Fixed public anchors baked into the recipe.
    anchors: list[dict] = Field(default_factory=list, sa_column=Column(JSONB, nullable=False))
    # NULL means not generated yet; an empty segments list is an intentional empty network.
    roads: dict | None = Field(default=None, sa_column=Column(JSONB(none_as_null=True), nullable=True))
    # Generator v2 only: one elevation byte per terrain cell, and fordable river polylines in registry coords.
    # NULL is the honest value for a v1 world, which has neither (not an unpopulated default).
    elevation: list[int] | None = Field(default=None, sa_column=Column(JSONB(none_as_null=True), nullable=True))
    rivers: list[list[list[float]]] | None = Field(
        default=None, sa_column=Column(JSONB(none_as_null=True), nullable=True)
    )


class WorldSnapshot(BaseUUIDModel, WorldSnapshotBase, TimeStampMixin, table=True):
    """The backend-owned generated world; the map renders this, not frontend geography."""

    __tablename__ = "worldsnapshot"

    __table_args__ = (UniqueConstraint("world_id", "generator_version", name="uq_worldsnapshot_world_version"),)
