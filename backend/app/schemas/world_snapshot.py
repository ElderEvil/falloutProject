"""Schemas for the backend-owned world snapshot (public base world)."""

from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, SerializerFunctionWrapHandler, model_serializer
from sqlmodel import SQLModel

RoadCoordinate = Annotated[float, Field(ge=0, le=100, allow_inf_nan=False)]


class WorldRoadRead(SQLModel):
    """Backend-validated centerline in registry coordinates, including rounded bends."""

    id: str
    location_id: UUID | None = None
    kind: Literal["highway", "country", "railroad"]
    points: Annotated[list[tuple[RoadCoordinate, RoadCoordinate]], Field(min_length=2)]
    tunnel: bool | None = Field(default=None, description="A straight bore through rock; omitted for open road")

    @model_serializer(mode="wrap")
    def _omit_open_tunnel(self, handler: SerializerFunctionWrapHandler) -> dict[str, object]:
        data = handler(self)
        if isinstance(data, dict) and "tunnel" in data and data["tunnel"] is None:
            data.pop("tunnel")
        return data


class WorldRoadsRead(SQLModel):
    """Additive cartography; versioning this layer never reseeds the base world."""

    version: int
    base_checksum: str
    checksum: str
    segments: list[WorldRoadRead]


class WorldRoadConnectionsResult(SQLModel):
    """Counts from an explicit public-place access-road pass."""

    added: int
    off_road: int
    already_connected: int
    removed: int


class WorldSlotRead(SQLModel):
    """One land-safe slot: stable index + registry coordinate."""

    slot_index: int
    coord_x: float
    coord_y: float


class RiverCourseRead(SQLModel):
    points: list[tuple[float, float]]
    widths: list[float]


class WorldSnapshotRead(SQLModel):
    """Public base-world snapshot; terrain is row-major over width x height.
    Private ownership, discoveries, and expedition state are never included.
    """

    world_id: str
    generator_version: int
    recipe_fingerprint: str
    snapshot_checksum: str
    width: int
    height: int
    terrain: list[str]
    slots: list[WorldSlotRead]
    roads: WorldRoadsRead | None = None
    # Generator v2 only: one elevation byte (0-255) per terrain cell, and fordable rivers in registry coords.
    elevation: list[int] | None = None
    rivers: list[list[tuple[float, float]]] | None = None
    # Each river's drawn course (smoothed, meandering, joined) with a width per point, both in registry units.
    # Derived from the rivers on read for the atlas and the plate guide alike; not stored.
    river_courses: list[RiverCourseRead] | None = None
