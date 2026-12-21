from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, StringConstraints

from app.models.user import UserBase
from app.utils.partial import optional
from app.utils.serialize_types import UTCDateTimeJSON


class DeathCauseBreakdown(BaseModel):
    """Breakdown of deaths by cause."""

    health: int = 0
    radiation: int = 0
    incident: int = 0
    exploration: int = 0
    combat: int = 0


class DeathStatsResponse(BaseModel):
    """Life/death statistics for a user."""

    total_dwellers_born: int = 0
    total_dwellers_died: int = 0
    deaths_by_cause: DeathCauseBreakdown
    revivable_count: int = 0
    permanently_dead_count: int = 0


NewPassword = Annotated[str, StringConstraints(min_length=8, max_length=128)]


class UserCreate(UserBase):
    password: NewPassword


class UserRead(UserBase):
    id: UUID
    created_at: UTCDateTimeJSON
    updated_at: UTCDateTimeJSON
    email_verified: bool
    has_password: bool


class UserWithTokens(UserRead):
    access_token: str
    refresh_token: str
    token_type: str


@optional()
class UserUpdate(UserBase):
    password: str | None
