from typing import TYPE_CHECKING
from uuid import UUID

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, Relationship, SQLModel

from app.models.base import BaseUUIDModel, TimeStampMixin

if TYPE_CHECKING:
    from app.models.user import User


class UserProfileBase(SQLModel):
    bio: str | None = Field(default=None, max_length=500)
    # Signed CDN URLs exceed 255; a truncated URL 404s instead of rendering.
    avatar_url: str | None = Field(default=None, max_length=2048)
    preferences: dict | None = Field(default=None, sa_column=sa.Column(JSONB))

    total_dwellers_created: int = Field(default=0, ge=0)
    total_caps_earned: int = Field(default=0, ge=0)
    total_explorations: int = Field(default=0, ge=0)
    total_rooms_built: int = Field(default=0, ge=0)
    total_incidents: int = Field(default=0, ge=0, description="Total vault incidents spawned")
    total_incidents_won: int = Field(default=0, ge=0, description="Total vault incidents resolved successfully")
    total_incidents_lost: int = Field(default=0, ge=0, description="Total vault incidents failed")

    total_dwellers_born: int = Field(default=0, ge=0, description="Total dwellers born via breeding")
    total_dwellers_died: int = Field(default=0, ge=0, description="Total dweller deaths")
    deaths_by_health: int = Field(default=0, ge=0, description="Deaths from health reaching 0")
    deaths_by_radiation: int = Field(default=0, ge=0, description="Deaths from radiation threshold")
    deaths_by_incident: int = Field(default=0, ge=0, description="Deaths from vault incidents")
    deaths_by_exploration: int = Field(default=0, ge=0, description="Deaths during wasteland exploration")
    deaths_by_combat: int = Field(default=0, ge=0, description="Deaths from combat encounters")


class UserProfile(BaseUUIDModel, UserProfileBase, TimeStampMixin, table=True):
    user_id: UUID = Field(foreign_key="user.id", unique=True, index=True, ondelete="CASCADE")
    user: "User" = Relationship(back_populates="profile")

    def __str__(self):
        return f"Profile of User {self.user_id}"
