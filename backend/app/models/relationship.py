from datetime import datetime
from typing import TYPE_CHECKING
from uuid import UUID

import sqlalchemy as sa
from sqlmodel import Field, Relationship, SQLModel

from app.core.enums import RelationshipTypeEnum
from app.models.base import BaseUUIDModel, TimeStampMixin
from app.utils.types import UTCDateTime

if TYPE_CHECKING:
    from app.models.dweller import Dweller


class RelationshipBase(SQLModel):
    dweller_1_id: UUID = Field(
        sa_column=sa.Column(sa.UUID, sa.ForeignKey("dweller.id", ondelete="CASCADE"), index=True),
    )
    dweller_2_id: UUID = Field(
        sa_column=sa.Column(sa.UUID, sa.ForeignKey("dweller.id", ondelete="CASCADE"), index=True),
    )
    relationship_type: RelationshipTypeEnum = Field(default=RelationshipTypeEnum.ACQUAINTANCE)
    affinity: int = Field(default=0, ge=-100, le=100)


class Relationship(BaseUUIDModel, RelationshipBase, TimeStampMixin, table=True):
    """Tracks relationships between two dwellers."""

    # Ruling state for a derived petition; not part of the public relationship payload.
    last_ruled_at: datetime | None = Field(default=None, sa_type=UTCDateTime)
    last_ruling: str | None = Field(default=None, sa_column=sa.Column(sa.String(16), nullable=True))
    # Ticks the pair has sat on the petition board unruled; reset the moment it leaves.
    neglected_ticks: int = Field(default=0, ge=0)

    dweller_1: "Dweller" = Relationship(
        sa_relationship_kwargs={
            "foreign_keys": "[Relationship.dweller_1_id]",
            "primaryjoin": "Relationship.dweller_1_id==Dweller.id",
        }
    )
    dweller_2: "Dweller" = Relationship(
        sa_relationship_kwargs={
            "foreign_keys": "[Relationship.dweller_2_id]",
            "primaryjoin": "Relationship.dweller_2_id==Dweller.id",
        }
    )

    def __str__(self):
        return f"Relationship({self.relationship_type}): {self.dweller_1_id} <-> {self.dweller_2_id}"
